import { POE2Cache, poe2 as defaultPoe2 } from '../poe2_cache.js';
import { isInGameMemorySafe } from './offsets.js';
import { onSessionReset } from './unified_menu_host.js';
import { matchZoneCodeGlob } from './zone_guide.js';
import {
  POE2_1_0_BOSS_ARENA_TGTS,
  POE2_1_0_STAIRS_TGTS,
  getAreaLandmarkBundle,
  matchEntityPoi,
} from '../generated/poe2_1_0_tgt_data.js';

export { POE2_1_0_BOSS_ARENA_TGTS, POE2_1_0_STAIRS_TGTS, getAreaLandmarkBundle, matchEntityPoi, matchZoneCodeGlob };

function alt(pattern, opts = {}) {
  return Object.freeze({
    pattern,
    expectedCount: opts.expectedCount || 1,
    singleBeacon: !!opts.singleBeacon,
    label: opts.label || 'Boss',
  });
}

function mapArena(specificPatterns, opts = {}) {
  const list = Array.isArray(specificPatterns) ? specificPatterns : [specificPatterns];
  const singleBeacon = !!opts.singleBeacon;
  const label = opts.label || 'Boss';
  const boss = [...list, 'Arena[_-]?\\d', 'BossArena'];
  const alternatives = [
    ...list.map((p) => alt(p, { singleBeacon, label })),
    alt('Arena[_-]?\\d', { label }),
    alt('BossArena', { label }),
  ];
  return Object.freeze({ boss: Object.freeze(boss), alternatives: Object.freeze(alternatives), singleBeacon });
}

export const TARGETS_DB = Object.freeze({
  _default: {
    boss: [
      'Arena[_-]?\\d',
      'BossArena',
      'pillararena',
      'arenatransition',
      'pinnacle',
      'tower_beacon',
      '(?:^|[/_-])boss(?:arena|room|tile|transition|wall|man|_?0?\\d|\\.|\\.tdt$)',
    ],
    alternatives: [
      alt('Arena[_-]?\\d'),
      alt('BossArena'),
      alt('pillararena', { singleBeacon: true }),
      alt('arenatransition', { singleBeacon: true }),
      alt('pinnacle', { singleBeacon: true }),
      alt('tower_beacon', { singleBeacon: true }),
      alt('(?:^|[/_-])boss(?:arena|room|tile|transition|wall|man|_?0?\\d|\\.|\\.tdt$)'),
    ],
  },

  mapcenotes: {
    boss: ['CenotesArena'],
    alternatives: [alt('CenotesArena')],
  },
  mapchannel: {
    boss: ['Channel/Tiles/(Centre|Side|diag)Pattern'],
    alternatives: [alt('Channel/Tiles/(Centre|Side|diag)Pattern')],
  },
  mapashlands: mapArena(['Ashlands.*(Arena|Boss)']),
  mapbirdcolony: mapArena(['BirdColony.*(Arena|Boss)', 'ShrikeIslandArena']),
  mapcatacombs: mapArena(['Catacombs.*(Arena|Boss)', '(Mausoleum|Tomb)Boss']),
  mapkingdomsedge: mapArena(['KingdomsEdge.*(Arena|Boss)']),
  maptrail: mapArena(['Trail.*(Arena|Boss)']),
  mapwillow: {
    boss: ['Maps/Willow/.*arena_flat', 'Willow.*Arena', 'arena_flat'],
    alternatives: [alt('Maps/Willow/.*arena_flat'), alt('arena_flat'), alt('Willow.*Arena')],
  },
  mapbluff: {
    boss: ['Maps/Bluff/Tiles/Feature/Beacon_01', 'Beacon_01', 'tower_beacon'],
    alternatives: [
      alt('Maps/Bluff/Tiles/Feature/Beacon_01', { singleBeacon: true, label: 'Beacon' }),
      alt('Beacon_01', { singleBeacon: true, label: 'Beacon' }),
      alt('tower_beacon', { singleBeacon: true, label: 'Beacon' }),
    ],
    singleBeacon: true,
  },
  mapmesa: {
    boss: ['Maps/Mesa/Tiles/PeakArena_01', 'Maps/Mesa/Tiles/Peak', 'Peak\\.tdt', 'tower_beacon'],
    alternatives: [
      alt('Maps/Mesa/Tiles/PeakArena_01', { singleBeacon: true, label: 'Boss' }),
      alt('Maps/Mesa/Tiles/Peak', { singleBeacon: true, label: 'Beacon' }),
      alt('Peak\\.tdt', { singleBeacon: true, label: 'Beacon' }),
      alt('tower_beacon', { singleBeacon: true, label: 'Beacon' }),
    ],
    singleBeacon: true,
  },
  maplosttowers: {
    boss: ['Maps/LostTowers/Tiles/PillarArena01', 'tower_beacon', 'PillarUpper_StairsUp_01'],
    alternatives: [
      alt('Maps/LostTowers/Tiles/PillarArena01', { singleBeacon: true, label: 'Beacon' }),
      alt('tower_beacon', { singleBeacon: true, label: 'Beacon' }),
      alt('PillarUpper_StairsUp_01', { singleBeacon: true, label: 'Stairs' }),
    ],
    singleBeacon: true,
  },
  maplosttowers_noboss: {
    boss: ['tower_beacon', 'PillarUpper_StairsUp_01'],
    alternatives: [
      alt('tower_beacon', { singleBeacon: true, label: 'Beacon' }),
      alt('PillarUpper_StairsUp_01', { singleBeacon: true, label: 'Stairs' }),
    ],
    singleBeacon: true,
  },
  mapalpineridge: {
    boss: ['pinnacle', 'tower_beacon'],
    alternatives: [
      alt('pinnacle', { singleBeacon: true, label: 'Beacon' }),
      alt('tower_beacon', { singleBeacon: true, label: 'Beacon' }),
    ],
    singleBeacon: true,
  },
  mapswamptower: {
    boss: ['Maps/SwampTower/Tiles/CentrePillar_02', 'SinkingSpire.*(Arena|Beacon|Boss)', 'tower_beacon', 'StairsUp'],
    alternatives: [
      alt('tower_beacon', { singleBeacon: true, label: 'Beacon' }),
      alt('Maps/SwampTower/Tiles/CentrePillar_02', { singleBeacon: true }),
      alt('SinkingSpire.*(Arena|Beacon|Boss)', { singleBeacon: true, label: 'Beacon' }),
      alt('StairsUp', { expectedCount: 5, singleBeacon: true, label: 'Stairs' }),
    ],
    singleBeacon: true,
  },
  'mapsuntemple*': {
    boss: ['stairsup', 'BossArena', 'Arena[_-]?\\d'],
    alternatives: [
      alt('stairsup', { expectedCount: 2, singleBeacon: true, label: 'Stairs Up' }),
      alt('BossArena'),
      alt('Arena[_-]?\\d'),
    ],
  },
  mapsteamingsprings: mapArena(['SpringArena']),
  mapspring_: mapArena(['SpringArena']),
  mapspring: mapArena(['SpringArena']),
  mapsevenwaters: {
    boss: ['SevenWaters/Tiles/Feature/Arena_Transition_01', 'Confluence.*(Arena|Boss)', 'CcSM_01', 'Arena[_-]?\\d'],
    alternatives: [
      alt('SevenWaters/Tiles/Feature/Arena_Transition_01', { singleBeacon: true }),
      alt('Confluence.*(Arena|Boss)'),
      alt('CcSM_01'),
      alt('Arena[_-]?\\d'),
    ],
  },
  mapderelictmansion: {
    boss: ['Derelict/Tiles/StairsUp_01', 'HoltenBossStairsDown_01', 'Arena[_-]?\\d'],
    alternatives: [
      alt('Derelict/Tiles/StairsUp_01', { singleBeacon: true, label: 'Boss stairs' }),
      alt('HoltenBossStairsDown_01', { singleBeacon: true, label: 'Boss stairs' }),
      alt('Arena[_-]?\\d'),
    ],
  },
  mapderelict: {
    boss: ['Derelict/Tiles/StairsUp_01', 'HoltenBossStairsDown_01', 'Arena[_-]?\\d'],
    alternatives: [
      alt('Derelict/Tiles/StairsUp_01', { singleBeacon: true, label: 'Boss stairs' }),
      alt('HoltenBossStairsDown_01', { singleBeacon: true, label: 'Boss stairs' }),
      alt('Arena[_-]?\\d'),
    ],
  },
  mapuniquemegalith: mapArena(['UniqueMegalith/Tiles/RitualClearing02']),
  mapmegalith: mapArena(['UniqueMegalith/Tiles/RitualClearing02']),

  maparidplains: mapArena(['AridPlains.*(Arena|Boss)', 'CcCc_ArenaGate']),
  mapaugury: mapArena(['MapAugury/AuguryArena', 'AuguryArena']),
  mapazmerianranges: mapArena(['AzmerianRanges.*(Arena|Boss)', 'CairnBrecon']),
  mapbackwash: mapArena(['Backwash.*(Arena|Boss)', 'HagWitchArena']),
  mapbastille: mapArena(['Bastille.*(Arena|Boss)', 'VillageArena_Garrison']),
  mapbloodwood: mapArena(['Bloodwood.*(Arena|Boss)', 'CanopyArena']),
  mapbloomingfield: mapArena(['BloomingField.*(Arena|Boss)', 'DolmenDeAzutan_03']),
  mapburialbog: mapArena(['BurialBog.*(Arena|Boss)', 'SandsweptMarsh/bossman']),
  mapcaldera: mapArena(['Caldera.*(Arena|Boss)', 'BossArena_Forge']),
  mapcanyon: mapArena(['Canyon.*(Arena|Boss)', 'MastodonArena']),
  mapcliffside: mapArena(['Cliffside.*(Arena|Boss)', 'KedgeBay/BossArena']),
  mapcreek: mapArena(['Creek.*(Arena|Boss)', 'WideRiver/CcSM_01']),
  mapcrimsonshores: mapArena(['CrimsonShores.*(Arena|Boss)', 'Shark_Arena']),
  mapcrypt: mapArena(['Crypt.*(Arena|Boss)', 'TombBoss_ArenaFloor']),
  mapdecay: mapArena(['Decay.*(Arena|Boss)', 'GrimTangle/feature/BossArena']),
  mapdeforestation: mapArena(['Deforestation.*(Arena|Boss)', 'CanopyArena']),
  mapdeserted: mapArena(['Deserted.*(Arena|Boss)', 'Desert.*Arena']),
  mapexcavation: mapArena(['Excavation.*(Arena|Boss)', 'Digsite.*(Arena|Boss)', 'Titan_Arena']),
  mapepitaph: mapArena(['Epitaph.*(Arena|Boss)', 'GraveyardArena']),
  mapflotsam: mapArena(['Flotsam.*(Arena|Boss)', 'SirenDonut']),
  mapforge: mapArena(['Forge.*(Arena|Boss)', 'Foundry_Bossroom', 'BossArena_Forge']),
  mapfortress: mapArena(['Fortress.*(Arena|Boss)', 'KethFort/Features/Arena']),
  mapfrozenfalls: mapArena(['FrozenFalls.*(Arena|Boss)', 'TwilightArena']),
  mapgreenhouse: mapArena(['Greenhouse.*(Arena|Boss)', 'PlantBoss_01']),
  mapgrimhaven: mapArena(['Grimhaven.*(Arena|Boss)', 'VillageArena']),
  mapheadland: mapArena(['Headland.*(Arena|Boss)', 'KedgeBay/BossArena']),
  maphiddengrotto: mapArena(['HiddenGrotto.*(Arena|Boss)', 'GoblinCaveArena']),
  maphive: mapArena(['Hive.*(Arena|Boss)', 'QueenKabalaRoom']),
  mapicecave: mapArena(['IceCave.*(Arena|Boss)', 'TwilightArena']),
  maploftysummit: mapArena(['LoftySummit.*(Arena|Boss)', 'PeakArena']),
  mapmarrow: mapArena(['Marrow.*(Arena|Boss)', 'MastodonArena']),
  mapmineshaft: mapArena(['Mineshaft.*(Arena|Boss)', 'Foundry_Bossroom']),
  mapmire: mapArena(['Mire.*(Arena|Boss)', 'SandsweptMarsh/bossman']),
  mapvaalfoundry: mapArena(['VaalFoundry.*(Arena|Boss)', 'MoltenVault.*(Arena|Boss)', 'TreasureVault/BossChannel']),
  mapnecropolis: mapArena(['Maps/Necropolis/Tiles/Boss_ArenaFloor', 'Boss_ArenaFloor']),
  mapoasis: mapArena(['Desert/Oasis/Features/OasisArena01', 'OasisArena']),
  mapornatechambers: mapArena(['OrnateChambers.*(Arena|Boss)', 'Chapel_boss_01']),
  mapovergrown: mapArena(['Maps/Overgrown/Tiles/OvergrownRuinArena_01', 'OvergrownRuinArena']),
  mappenitentiary: mapArena(['Maps/Penitentiary/Tiles/VillageArena_Garrison', 'VillageArena_Garrison']),
  mappit: mapArena(['Pit.*(Arena|Boss)', 'GoblinTownArena']),
  mapplantation: mapArena(['Plantation.*(Arena|Boss)', 'BurningWitchArena']),
  mapport: mapArena(['Port.*(Arena|Boss)', 'Oriath/Harbour/Features/Boss_Arena']),
  mapravine: mapArena(['Ravine.*(Arena|Boss)', 'titan_valley_boss']),
  maprazedfields: mapArena(['RazedFields.*(Arena|Boss)', 'VillageArena']),
  mapreservoir: mapArena(['Reservoir.*(Arena|Boss)', 'Machinarium/BossWall01']),
  mapriverhold: mapArena(['Riverhold.*(Arena|Boss)', 'WideRiver/CcSM_01']),
  mapriverside: mapArena(['Riverside.*(Arena|Boss)', 'WideRiver/CcSM_01']),
  maprockpools: mapArena(['Rockpools.*(Arena|Boss)', 'SirenDonut']),
  maprugosa: mapArena(['Rugosa.*(Arena|Boss)', 'BurningWitchArena']),
  maprupture: mapArena(['Maps/Rupture/Tiles/arena_01', 'Rupture.*Arena']),
  maprustbowl: mapArena(['Rustbowl.*(Arena|Boss)', 'Desert.*Arena']),
  mapsanctuary: mapArena(['Sanctuary.*(Arena|Boss)', 'Chapel_boss_01']),
  mapsandspit: mapArena(['Sandspit.*(Arena|Boss)', 'Shark_Arena']),
  mapsavanna: mapArena(['Savanna.*(Arena|Boss)', 'Maraketh/Arena/CentrePattern']),
  mapseepage: mapArena(['Seepage.*(Arena|Boss)', 'GrimTangle/feature/BossArena']),
  mapsinkhole: mapArena(['Sinkhole.*(Arena|Boss)', 'Pillars/Base/Arena/bossroom']),
  mapsinterrift: mapArena(['SinterRift.*(Arena|Boss)', 'Foundry_Bossroom']),
  mapslash: mapArena(['Slash.*(Arena|Boss)', 'CanopyArena']),
  mapslick: mapArena(['Slick.*(Arena|Boss)', 'SumpArena']),
  mapsnowfall: mapArena(['Snowfall.*(Arena|Boss)', 'TwilightArena']),
  mapspiderwoods: mapArena(['SpiderWoods.*(Arena|Boss)', 'GrimTangle/feature/BossArena']),
  mapsteppe: mapArena(['Steppe.*(Arena|Boss)', 'Maraketh/Arena/CentrePattern']),
  mapstronghold: mapArena(['Stronghold.*(Arena|Boss)', 'LowerPrison/Maximumprison']),
  mapsulphuriccaverns: mapArena([
    'Maps/SulphuricCaverns/Tiles/Features/SulphuricCaverns_Boss_01',
    'SulphuricCaverns_Boss',
  ]),
  mapsump: mapArena(['Maps/Sump/Tiles/SumpArena', 'SumpArena']),
  mapvaalfactory: mapArena(['VaalFactory.*(Arena|Boss)', 'Assembly.*(Arena|Boss)', 'Machinarium/BossWall01']),
  maptrenches: mapArena(['Trenches.*(Arena|Boss)', 'DreadnoughtArena']),
  mapvaalcity: mapArena(['VaalCity.*(Arena|Boss)', 'AggoratArena']),
  mapwaywardisle: mapArena(['WaywardIsle.*(Arena|Boss)', 'ShrikeIslandArena']),
  mapwetlands: mapArena(['Wetlands.*(Arena|Boss)', 'HagWitchArena']),
  mapwoodland: mapArena(['Woodland.*(Arena|Boss)', 'CanopyArena']),
  'mapprecursortower*': {
    boss: ['tower_beacon', 'pinnacle', 'PillarArena01', 'Beacon_01'],
    alternatives: [
      alt('tower_beacon', { singleBeacon: true, label: 'Beacon' }),
      alt('pinnacle', { singleBeacon: true, label: 'Beacon' }),
      alt('PillarArena01', { singleBeacon: true, label: 'Beacon' }),
      alt('Beacon_01', { singleBeacon: true, label: 'Beacon' }),
    ],
    singleBeacon: true,
  },
  mapuberdoryani: mapArena(['Maps/UberDoryani/Tiles/Doryani_Arena_01', 'Doryani_Arena']),
  'mapuberboss_*': mapArena(['Doryani_Arena_01', 'DreadnoughtArena_02', 'ArenaTop_01', 'Citadel.*Arena'], {
    singleBeacon: true,
  }),

  g1_2: { boss: ['HagWitchArena', 'hagwitch'], alternatives: [alt('HagWitchArena'), alt('hagwitch')] },
  g1_4: {
    boss: ['PlantBoss_01', 'BurnTheWitch_01'],
    alternatives: [
      alt('PlantBoss_01', { singleBeacon: true }),
      alt('BurnTheWitch_01', { singleBeacon: true, label: "Areagne's Hut" }),
    ],
  },
  g1_6: { boss: ['GrimTangle/feature/BossArena_01'], alternatives: [alt('GrimTangle/feature/BossArena_01')] },
  g1_7: { boss: ['Graveyard/Feature/GraveyardArena'], alternatives: [alt('Graveyard/Feature/GraveyardArena')] },
  g1_8: { boss: ['MausoleumBoss_ArenaFloor'], alternatives: [alt('MausoleumBoss_ArenaFloor')] },
  g1_9: { boss: ['TombBoss_ArenaFloor'], alternatives: [alt('TombBoss_ArenaFloor')] },
  g1_11: {
    boss: ['DolmenDeAzutan_03', 'CairnBrecon'],
    alternatives: [alt('DolmenDeAzutan_03'), alt('CairnBrecon', { singleBeacon: true, label: 'Crowbell Start' })],
  },
  g1_12: { boss: ['CanopyArena'], alternatives: [alt('CanopyArena')] },
  g1_13_1: { boss: ['Bosstile_01'], alternatives: [alt('Bosstile_01', { singleBeacon: true })] },
  g1_13_2: { boss: ['VillageArena_02'], alternatives: [alt('VillageArena_02')] },
  g1_15: { boss: ['ArenaTop_01', 'Chapel_boss_01'], alternatives: [alt('ArenaTop_01'), alt('Chapel_boss_01')] },
  g2_2: { boss: ['TraitorsPassage_Arena_01'], alternatives: [alt('TraitorsPassage_Arena_01')] },
  g2_3: { boss: ['Gates/Features/boss_arena'], alternatives: [alt('Gates/Features/boss_arena')] },
  g2_4_1: { boss: ['QueenKabalaRoom_01'], alternatives: [alt('QueenKabalaRoom_01')] },
  g2_4_3: {
    boss: [
      'Maraketh/Arena/CentrePattern_01',
      'Thickwall_BossTransition_01',
      'Floortrim_BossMedallion_01',
      'Thickwall_GoddessStatue_01',
    ],
    alternatives: [
      alt('Maraketh/Arena/CentrePattern_01'),
      alt('Thickwall_BossTransition_01', { singleBeacon: true, label: 'The Heart of Keth' }),
      alt('Floortrim_BossMedallion_01', { singleBeacon: true, label: 'Elemental Offering' }),
      alt('Thickwall_GoddessStatue_01', { singleBeacon: true, label: 'The Water Goddess' }),
    ],
  },
  g2_5_2: { boss: ['MastodonArena_01'], alternatives: [alt('MastodonArena_01')] },
  g2_6: { boss: ['titan_valley_boss_01'], alternatives: [alt('titan_valley_boss_01')] },
  g2_7: { boss: ['Titan_Arena_01'], alternatives: [alt('Titan_Arena_01')] },
  g2_8: { boss: ['Pillars/Base/Arena/bossroom_02'], alternatives: [alt('Pillars/Base/Arena/bossroom_02')] },
  g2_9_2: { boss: ['PillarArena'], alternatives: [alt('PillarArena')] },
  g2_10_2: { boss: ['Foundry_Bossroom_01'], alternatives: [alt('Foundry_Bossroom_01')] },
  g2_12_2: {
    boss: ['DreadnoughtArena_03', 'DreadnoughtArena_02'],
    alternatives: [
      alt('DreadnoughtArena_03', { label: 'The Faridun Throne' }),
      alt('DreadnoughtArena_02', { label: 'The Faridun Throne' }),
    ],
  },
  g3_1: { boss: ['SandsweptMarsh/bossman'], alternatives: [alt('SandsweptMarsh/bossman')] },
  g3_3: {
    boss: ['RuinedThinwall_Tri_06', 'StMW_KuamShrine_01'],
    alternatives: [
      alt('RuinedThinwall_Tri_06', { singleBeacon: true, label: 'Mighty Silverfist' }),
      alt('StMW_KuamShrine_01', { singleBeacon: true, label: 'Camp / Shrine' }),
    ],
    singleBeacon: true,
  },
  g3_6_2: { boss: ['Machinarium/BossWall01'], alternatives: [alt('Machinarium/BossWall01')] },
  g3_7: { boss: ['BurningWitchArena'], alternatives: [alt('BurningWitchArena')] },
  g3_9: { boss: ['TreasureVault/BossChannel_02'], alternatives: [alt('TreasureVault/BossChannel_02')] },
  g3_11: { boss: ['AggoratArena_01'], alternatives: [alt('AggoratArena_01')] },
  g3_16: {
    boss: ['AggoratArena_Past_01', 'AggoratOuterArena_02', 'Aggorat_AtziriAltar_01'],
    alternatives: [
      alt('AggoratArena_Past_01'),
      alt('AggoratOuterArena_02', { singleBeacon: true, label: 'Sacrificial Dagger (+2 Passive)' }),
      alt('Aggorat_AtziriAltar_01', { singleBeacon: true, label: 'Altar' }),
    ],
  },
  g3_17: { boss: ['Doryani_Arena_01'], alternatives: [alt('Doryani_Arena_01')] },
  g4_1_1: { boss: ['GoblinTownArena_01'], alternatives: [alt('GoblinTownArena_01')] },
  g4_1_2: {
    boss: ['GoblinCaveArena_01', 'GoblinCaveArena_02'],
    alternatives: [alt('GoblinCaveArena_01'), alt('GoblinCaveArena_02', { label: 'Rares' })],
  },
  g4_2_1: { boss: ['KedgeBay/BossArena_01'], alternatives: [alt('KedgeBay/BossArena_01')] },
  g4_2_2: { boss: ['JourneysEnd/BossArena_02'], alternatives: [alt('JourneysEnd/BossArena_02')] },
  g4_3_1: { boss: ['Shark_Arena_02'], alternatives: [alt('Shark_Arena_02')] },
  g4_3_2: { boss: ['SirenDonut_01'], alternatives: [alt('SirenDonut_01')] },
  g4_4_2: { boss: ['YamaArena_01'], alternatives: [alt('YamaArena_01')] },
  g4_5_2: { boss: ['LowerPrison/Maximumprison'], alternatives: [alt('LowerPrison/Maximumprison')] },
  g4_7: { boss: ['ShrikeIslandArena'], alternatives: [alt('ShrikeIslandArena')] },
  g4_8b: { boss: ['TwilightArena'], alternatives: [alt('TwilightArena')] },
  g4_10: { boss: ['BossArena_Forge_PCR_01'], alternatives: [alt('BossArena_Forge_PCR_01')] },
  g4_11_2: { boss: ['ArenaCombined_01'], alternatives: [alt('ArenaCombined_01')] },
  g5_1: {
    boss: ['Oriath/Harbour/Features/Boss_Arena_01'],
    alternatives: [alt('Oriath/Harbour/Features/Boss_Arena_01')],
  },
  g6_2: { boss: ['KethFort/Features/Arena_01'], alternatives: [alt('KethFort/Features/Arena_01')] },

  g1_3: {
    boss: ['Mudburrow/Path/path_St_Spawner_v02_01'],
    alternatives: [alt('Mudburrow/Path/path_St_Spawner_v02_01', { singleBeacon: true, label: 'To Devourer' })],
    singleBeacon: true,
  },
  abyss_intro: {
    boss: ['AbyssHub/Tiles/AbyssPitFeature_01'],
    alternatives: [alt('AbyssHub/Tiles/AbyssPitFeature_01', { singleBeacon: true, label: 'Rare Fight' })],
    singleBeacon: true,
  },
  g2_13: {
    boss: ['KethAscendancy/Level_1/Feature/pedestal_02'],
    alternatives: [alt('KethAscendancy/Level_1/Feature/pedestal_02', { singleBeacon: true, label: 'Relic Altar' })],
    singleBeacon: true,
  },
  g3_4: {
    boss: ['NextFeatures/dungeon_altar_v01_01'],
    alternatives: [
      alt('NextFeatures/dungeon_altar_v01_01', { singleBeacon: true, label: 'Quest close - passive effects' }),
    ],
    singleBeacon: true,
  },
  g3_6_1: {
    boss: ['NextFeatures/dungeon_door_thin_boss'],
    alternatives: [
      alt('NextFeatures/dungeon_door_thin_boss', { singleBeacon: true, label: 'The Oubliette (10% Fire Res)' }),
    ],
    singleBeacon: true,
  },
  g4_4_1: {
    boss: ['CoralSinkhole/Arena/SudokuArena_03', 'Sinkhole_Spiral_QuarterHeight_WalkableHalf_01'],
    alternatives: [
      alt('CoralSinkhole/Arena/SudokuArena_03', { label: 'Pay respects at end' }),
      alt('Sinkhole_Spiral_QuarterHeight_WalkableHalf_01', { singleBeacon: true, label: 'Hall of the dead' }),
    ],
  },
  p1_2: {
    boss: ['UniqueMegalith/Tiles/RitualClearing02'],
    alternatives: [alt('UniqueMegalith/Tiles/RitualClearing02', { singleBeacon: true, label: 'Boss' })],
    singleBeacon: true,
  },
  p1_4: {
    boss: ['Part1/P1_4/Chaple_01', 'p1_4/holtondocktransition'],
    alternatives: [
      alt('Part1/P1_4/Chaple_01', { label: 'Bosses' }),
      alt('p1_4/holtondocktransition', { singleBeacon: true, label: 'Soul Ferryman - Sells runes' }),
    ],
  },
  p1_5: {
    boss: ['Part1/P1_5/Holten_Prison_Bossroom'],
    alternatives: [alt('Part1/P1_5/Holten_Prison_Bossroom', { singleBeacon: true, label: 'Boss' })],
    singleBeacon: true,
  },
  p1_6: {
    boss: ['Derelict/Tiles/StairsUp_01', 'Derelict/Tiles/HoltenBossStairsDown_01'],
    alternatives: [
      alt('Derelict/Tiles/StairsUp_01', { singleBeacon: true, label: 'Boss stairs' }),
      alt('Derelict/Tiles/HoltenBossStairsDown_01', { singleBeacon: true, label: 'Boss stairs' }),
    ],
    singleBeacon: true,
  },
  p2_1: {
    boss: [
      'Part2/P2_1/Salt_Waste_Bossroom',
      'Part2/P2_1/Titan_Forge',
      'Part2/P2_1/SaltWaste_Building_Landmark_01',
      'Desert/Oasis/Ruins/ruinwall_Tri_01',
    ],
    alternatives: [
      alt('Part2/P2_1/Salt_Waste_Bossroom', { label: 'Bosses' }),
      alt('Part2/P2_1/Titan_Forge', { singleBeacon: true, label: 'Forge' }),
      alt('Part2/P2_1/SaltWaste_Building_Landmark_01', { singleBeacon: true, label: 'Seal' }),
      alt('Desert/Oasis/Ruins/ruinwall_Tri_01', { singleBeacon: true, label: 'Torbik' }),
    ],
  },
  p2_3: {
    boss: ['Part2/P2_3/BossRoomTile', 'P2_3/Tiles/SealPillar_01'],
    alternatives: [
      alt('Part2/P2_3/BossRoomTile', { singleBeacon: true, label: 'Boss' }),
      alt('P2_3/Tiles/SealPillar_01', { expectedCount: 2, singleBeacon: true, label: '2 Seal locations - Loot' }),
    ],
    singleBeacon: true,
  },
  p2_6: {
    boss: ['SevenWaters/Tiles/Feature/Arena_Transition_01', 'SevenWaters/Tiles/BuildingWall/BuildingWall_X_01'],
    alternatives: [
      alt('SevenWaters/Tiles/Feature/Arena_Transition_01', { singleBeacon: true, label: 'Entrance' }),
      alt('SevenWaters/Tiles/BuildingWall/BuildingWall_X_01', { singleBeacon: true, label: 'Pillars - Buff choice' }),
    ],
    singleBeacon: true,
  },
  p2_7: {
    boss: ['Part2/P2_7/Qimah_bossroom', 'SevenWaters/Tiles/BuildingWall/BuildingWall_X_01'],
    alternatives: [
      alt('Part2/P2_7/Qimah_bossroom', { label: 'Boss' }),
      alt('SevenWaters/Tiles/BuildingWall/BuildingWall_X_01', { singleBeacon: true, label: 'Pillars - Buff choice' }),
    ],
  },
  p3_2: {
    boss: ['Part3/P3_2/KriarVillage_Bossroom'],
    alternatives: [alt('Part3/P3_2/KriarVillage_Bossroom', { singleBeacon: true, label: 'Boss' })],
    singleBeacon: true,
  },
  p3_3: {
    boss: ['Part3/P3_3/GlacialTarn_Bossroom', 'FrozenFalls/Tiles/Cove_01'],
    alternatives: [
      alt('Part3/P3_3/GlacialTarn_Bossroom', { singleBeacon: true, label: 'Boss' }),
      alt('FrozenFalls/Tiles/Cove_01', { singleBeacon: true, label: 'Coves' }),
    ],
    singleBeacon: true,
  },
  p3_4: {
    boss: ['Part3/P3_4/Cave_Bossroom'],
    alternatives: [alt('Part3/P3_4/Cave_Bossroom', { singleBeacon: true, label: 'Boss' })],
    singleBeacon: true,
  },
  p3_6: {
    boss: ['Part3/P3_6/Ravine_Bossroom'],
    alternatives: [alt('Part3/P3_6/Ravine_Bossroom', { singleBeacon: true, label: 'Boss' })],
    singleBeacon: true,
  },
  p3_7: {
    boss: ['Part3/P3_7/BloodVault_Bossroom'],
    alternatives: [alt('Part3/P3_7/BloodVault_Bossroom', { singleBeacon: true, label: 'Boss' })],
    singleBeacon: true,
  },
});

const WILDCARD_ENTRIES = Object.freeze(
  Object.keys(TARGETS_DB)
    .filter((k) => k.includes('*'))
    .map((k) => Object.freeze({ pattern: k, entry: TARGETS_DB[k] }))
);

function lookupAreaEntry(areaId) {
  if (!areaId) return TARGETS_DB._default;
  const key = String(areaId).toLowerCase();
  if (Object.prototype.hasOwnProperty.call(TARGETS_DB, key)) {
    return TARGETS_DB[key];
  }
  const stripped = key.replace(/^c_/, '').replace(/_(?:no)?boss$/, '');
  if (stripped && stripped !== key && Object.prototype.hasOwnProperty.call(TARGETS_DB, stripped)) {
    return TARGETS_DB[stripped];
  }
  for (let i = 0; i < WILDCARD_ENTRIES.length; i++) {
    const pat = WILDCARD_ENTRIES[i].pattern;
    if (matchZoneCodeGlob(pat, key) || (stripped && matchZoneCodeGlob(pat, stripped))) {
      return WILDCARD_ENTRIES[i].entry;
    }
  }
  return TARGETS_DB._default;
}

function probeWalkableSafe(isWalkableFn, x, y) {
  try {
    return Boolean(isWalkableFn(x, y));
  } catch (_) {
    return false;
  }
}

export function selectWalkableMarker(gx, gy, isWalkableFn, maxRadius = 64) {
  if (!Number.isFinite(gx) || !Number.isFinite(gy)) {
    return { x: 0, y: 0, snapped: false, snapDist: 0, walkable: false };
  }
  const cx = Math.round(gx);
  const cy = Math.round(gy);
  if (typeof isWalkableFn !== 'function') {
    return { x: gx, y: gy, snapped: false, snapDist: 0, walkable: false };
  }

  if (probeWalkableSafe(isWalkableFn, cx, cy)) {
    return { x: cx, y: cy, snapped: false, snapDist: 0, walkable: true };
  }

  const rawMax = Number(maxRadius);
  if (Number.isFinite(rawMax) && rawMax <= 0) {
    return { x: gx, y: gy, snapped: false, snapDist: 0, walkable: false };
  }
  const rMax = Math.max(1, Math.min(128, Math.floor(Number.isFinite(rawMax) ? rawMax : 64)));

  let r = 1;
  while (r <= rMax) {
    const step = r > 32 ? 4 : r > 16 ? 2 : 1;
    let bestX = 0;
    let bestY = 0;
    let bestD2 = Infinity;

    const consider = (px, py) => {
      if (!probeWalkableSafe(isWalkableFn, px, py)) return;
      const ddx = px - cx;
      const ddy = py - cy;
      const d2 = ddx * ddx + ddy * ddy;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestX = px;
        bestY = py;
      }
    };

    const topY = cy - r;
    const botY = cy + r;
    let lastDx = -r - 1;
    for (let dx = -r; dx <= r; dx += step) {
      lastDx = dx;
      consider(cx + dx, topY);
      consider(cx + dx, botY);
    }
    if (lastDx < r) {
      consider(cx + r, topY);
      consider(cx + r, botY);
    }
    const leftX = cx - r;
    const rightX = cx + r;
    for (let dy = -r + step; dy <= r - step; dy += step) {
      consider(leftX, cy + dy);
      consider(rightX, cy + dy);
    }
    if (bestD2 < Infinity) {
      return { x: bestX, y: bestY, snapped: true, snapDist: r, walkable: true };
    }
    if (r === rMax) break;
    r = r + step > rMax ? rMax : r + step;
  }

  return { x: gx, y: gy, snapped: false, snapDist: 0, walkable: false };
}

export function kMeansClusters(points, k = 1) {
  if (!Array.isArray(points) || points.length === 0) return [];
  const unique = [];
  const seen = new Set();
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    const key = `${Math.round(p.x)}:${Math.round(p.y)}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push({ x: p.x, y: p.y });
    }
  }
  const n = unique.length;
  if (n === 0) return [];

  const numClusters = Math.max(1, Math.min(Math.floor(Number(k) || 1), n));
  if (numClusters === 1) {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < n; i++) {
      sx += unique[i].x;
      sy += unique[i].y;
    }
    const mx = sx / n;
    const my = sy / n;
    let ext2 = 0;
    for (let i = 0; i < n; i++) {
      const dx = unique[i].x - mx;
      const dy = unique[i].y - my;
      const d2 = dx * dx + dy * dy;
      if (d2 > ext2) ext2 = d2;
    }
    return [{ x: mx, y: my, size: n, extent: Math.sqrt(ext2), points: unique }];
  }

  if (numClusters >= n) {
    return unique.map((p) => ({ x: p.x, y: p.y, size: 1, extent: 0, points: [p] }));
  }

  const selected = [0];
  const isSeed = new Uint8Array(n);
  isSeed[0] = 1;
  while (selected.length < numClusters) {
    let bestIdx = -1;
    let bestMinD2 = -1;
    for (let i = 0; i < n; i++) {
      if (isSeed[i]) continue;
      const ux = unique[i].x;
      const uy = unique[i].y;
      let minD2 = Infinity;
      for (let s = 0; s < selected.length; s++) {
        const c = unique[selected[s]];
        const dx = ux - c.x;
        const dy = uy - c.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < minD2) minD2 = d2;
      }
      if (minD2 > bestMinD2) {
        bestMinD2 = minD2;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    isSeed[bestIdx] = 1;
    selected.push(bestIdx);
  }

  const assign = new Int32Array(n);
  const meanX = new Float64Array(numClusters);
  const meanY = new Float64Array(numClusters);
  for (let c = 0; c < selected.length; c++) {
    meanX[c] = unique[selected[c]].x;
    meanY[c] = unique[selected[c]].y;
  }
  const actualK = selected.length;
  for (let i = 0; i < n; i++) {
    const ux = unique[i].x;
    const uy = unique[i].y;
    let best = 0;
    let bestD2 = Infinity;
    for (let c = 0; c < actualK; c++) {
      const dx = ux - meanX[c];
      const dy = uy - meanY[c];
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = c;
      }
    }
    assign[i] = best;
  }

  const maxIters = Math.min(100, n * 10);
  const sx = new Float64Array(actualK);
  const sy = new Float64Array(actualK);
  const cnt = new Int32Array(actualK);
  for (let iter = 0; iter < maxIters; iter++) {
    sx.fill(0);
    sy.fill(0);
    cnt.fill(0);
    for (let i = 0; i < n; i++) {
      const c = assign[i];
      sx[c] += unique[i].x;
      sy[c] += unique[i].y;
      cnt[c]++;
    }
    let empty = false;
    for (let c = 0; c < actualK; c++) {
      if (cnt[c] === 0) {
        empty = true;
        break;
      }
      meanX[c] = sx[c] / cnt[c];
      meanY[c] = sy[c] / cnt[c];
    }
    if (empty) break;

    let changed = false;
    for (let i = 0; i < n; i++) {
      const curC = assign[i];
      if (cnt[curC] <= 1) continue;
      const ux = unique[i].x;
      const uy = unique[i].y;
      let best = curC;
      let bestD2 = Infinity;
      for (let c = 0; c < actualK; c++) {
        const dx = ux - meanX[c];
        const dy = uy - meanY[c];
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = c;
        }
      }
      if (best !== curC) {
        cnt[curC]--;
        cnt[best]++;
        assign[i] = best;
        changed = true;
      }
    }
    if (!changed) break;
  }

  const groups = Array.from({ length: actualK }, () => []);
  for (let i = 0; i < n; i++) {
    groups[assign[i]].push(unique[i]);
  }

  const out = [];
  for (let c = 0; c < actualK; c++) {
    const g = groups[c];
    if (g.length === 0) continue;
    let sumX = 0;
    let sumY = 0;
    for (let i = 0; i < g.length; i++) {
      sumX += g[i].x;
      sumY += g[i].y;
    }
    const mx = sumX / g.length;
    const my = sumY / g.length;
    let ext2 = 0;
    for (let i = 0; i < g.length; i++) {
      const dx = g[i].x - mx;
      const dy = g[i].y - my;
      const d2 = dx * dx + dy * dy;
      if (d2 > ext2) ext2 = d2;
    }
    out.push({ x: mx, y: my, size: g.length, extent: Math.sqrt(ext2), points: g });
  }
  return out;
}

function findDensestIndex(valid, r, r2) {
  const n = valid.length;
  if (n <= 64) {
    let bestI = 0;
    let bestCount = -1;
    for (let i = 0; i < n; i++) {
      let c = 0;
      const xi = valid[i].x;
      const yi = valid[i].y;
      for (let j = 0; j < n; j++) {
        const dx = xi - valid[j].x;
        const dy = yi - valid[j].y;
        if (dx * dx + dy * dy <= r2) c++;
      }
      if (c > bestCount) {
        bestCount = c;
        bestI = i;
      }
    }
    return bestI;
  }

  const cellSize = Math.max(1, r);
  const invCell = 1 / cellSize;
  const buckets = new Map();
  const cellKey = (cx, cy) => (cx + 0x100000) * 0x200000 + (cy + 0x100000);
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(valid[i].x * invCell);
    const cy = Math.floor(valid[i].y * invCell);
    const k = cellKey(cx, cy);
    let b = buckets.get(k);
    if (!b) {
      b = [];
      buckets.set(k, b);
    }
    b.push(i);
  }

  const sampleStep = n > 512 ? Math.ceil(n / 512) : 1;
  let bestI = 0;
  let bestCount = -1;
  for (let i = 0; i < n; i += sampleStep) {
    const xi = valid[i].x;
    const yi = valid[i].y;
    const cx = Math.floor(xi * invCell);
    const cy = Math.floor(yi * invCell);
    let c = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const b = buckets.get(cellKey(cx + dx, cy + dy));
        if (!b) continue;
        for (let bi = 0; bi < b.length; bi++) {
          const p = valid[b[bi]];
          const ddx = xi - p.x;
          const ddy = yi - p.y;
          if (ddx * ddx + ddy * ddy <= r2) c++;
        }
      }
    }
    if (c > bestCount) {
      bestCount = c;
      bestI = i;
    }
  }
  return bestI;
}

export function densestClusterCenter(points, radius = 130, isWalkableFn = null) {
  if (!Array.isArray(points) || points.length === 0) return null;
  const valid = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      valid.push(p);
    }
  }
  const n = valid.length;
  if (n === 0) return null;
  const hasWalk = typeof isWalkableFn === 'function';
  if (n <= 2) {
    let sx = 0;
    let sy = 0;
    let weightSum = 0;
    for (let i = 0; i < n; i++) {
      const w = hasWalk && probeWalkableSafe(isWalkableFn, Math.round(valid[i].x), Math.round(valid[i].y)) ? 100 : 1;
      sx += valid[i].x * w;
      sy += valid[i].y * w;
      weightSum += w;
    }
    const mx = sx / weightSum;
    const my = sy / weightSum;
    let ext2 = 0;
    for (let i = 0; i < n; i++) {
      const dx = valid[i].x - mx;
      const dy = valid[i].y - my;
      const d2 = dx * dx + dy * dy;
      if (d2 > ext2) ext2 = d2;
    }
    return { x: mx, y: my, size: n, extent: Math.sqrt(ext2) };
  }

  const r = Math.max(1, Number(radius) || 130);
  const r2 = r * r;
  const bestI = findDensestIndex(valid, r, r2);

  const cx = valid[bestI].x;
  const cy = valid[bestI].y;
  let sx = 0;
  let sy = 0;
  let weightSum = 0;
  let cnt = 0;
  const walkMemo = hasWalk ? new Map() : null;
  for (let j = 0; j < n; j++) {
    const dx = valid[j].x - cx;
    const dy = valid[j].y - cy;
    if (dx * dx + dy * dy <= r2) {
      let w = 1;
      if (walkMemo) {
        const rx = Math.round(valid[j].x);
        const ry = Math.round(valid[j].y);
        const key = (rx + 0x10000) * 0x20000 + (ry + 0x10000);
        let ok = walkMemo.get(key);
        if (ok === undefined) {
          ok = probeWalkableSafe(isWalkableFn, rx, ry);
          walkMemo.set(key, ok);
        }
        if (ok) w = 100;
      }
      sx += valid[j].x * w;
      sy += valid[j].y * w;
      weightSum += w;
      cnt++;
    }
  }
  if (cnt <= 0 || weightSum <= 0) return null;
  const mx = sx / weightSum;
  const my = sy / weightSum;
  let ext2 = 0;
  for (let j = 0; j < n; j++) {
    const dx = valid[j].x - cx;
    const dy = valid[j].y - cy;
    if (dx * dx + dy * dy <= r2) {
      const ex = valid[j].x - mx;
      const ey = valid[j].y - my;
      const d2 = ex * ex + ey * ey;
      if (d2 > ext2) ext2 = d2;
    }
  }
  return { x: mx, y: my, size: cnt, extent: Math.sqrt(ext2) };
}

function resolvePoe2Arg(poe2OrOpts, maybeOpts) {
  if (poe2OrOpts && typeof poe2OrOpts.getTgtLocations === 'function') {
    return { p: poe2OrOpts, opts: maybeOpts || {} };
  }
  const raw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  const p = raw || defaultPoe2;
  const opts = poe2OrOpts && typeof poe2OrOpts === 'object' ? poe2OrOpts : maybeOpts || {};
  return { p, opts };
}

function escapeRegexLiteral(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const _regexCache = new Map();

function getCachedRegex(pattern) {
  const key = String(pattern || '');
  if (!key) return null;
  if (_regexCache.has(key)) return _regexCache.get(key);
  let rx;
  try {
    rx = new RegExp(key, 'i');
  } catch (_) {
    rx = null;
  }
  if (_regexCache.size > 512) _regexCache.clear();
  _regexCache.set(key, rx);
  return rx;
}

const BOSS_LANDMARK_RX = /boss|arena|beacon|pinnacle|stronghold|sanctum|throne|citadel|monolith|altar/i;

const POE2_1_0_BOSS_ALTS = Object.freeze(
  POE2_1_0_BOSS_ARENA_TGTS.map((b) => alt(escapeRegexLiteral(b.path), { singleBeacon: true, label: b.label || 'Boss' }))
);

function buildAlternativesForEntry(entry, areaId = '') {
  const base = !entry
    ? TARGETS_DB._default.alternatives
    : Array.isArray(entry.alternatives) && entry.alternatives.length > 0
      ? entry.alternatives
      : Array.isArray(entry.boss) && entry.boss.length > 0
        ? entry.boss.map((pattern) => ({
            pattern,
            expectedCount: entry.expectedCount || 1,
            singleBeacon: !!entry.singleBeacon,
            label: 'Boss',
          }))
        : TARGETS_DB._default.alternatives;

  const out = base.slice();
  const isDefaultFallback = !entry || entry === TARGETS_DB._default;

  if (areaId) {
    const bundle = getAreaLandmarkBundle(areaId);
    for (let i = 0; i < bundle.tgts.length; i++) {
      const t = bundle.tgts[i];
      if (!t || !t.path) continue;
      if (!BOSS_LANDMARK_RX.test(`${t.label || ''} ${t.path}`)) continue;
      out.push(alt(escapeRegexLiteral(t.path), { singleBeacon: true, label: t.label || 'Boss' }));
    }
  }

  if (isDefaultFallback) {
    for (let i = 0; i < POE2_1_0_BOSS_ALTS.length; i++) {
      out.push(POE2_1_0_BOSS_ALTS[i]);
    }
  }
  return out;
}

const PRIMARY_BOSS_MINIMAP_ICON_IDS = new Set([805, 817, 836, 1217]);
const LEGACY_BOSS_MINIMAP_ICON_ID = 631;

function matchBossRoomMinimapIconFallback(p, isWalkableFn, maxSnapRadius) {
  if (!p || typeof p.getMinimapIcons !== 'function') return null;
  let primaryUnwalkable = null;
  let legacyWalkable = null;
  let legacyUnwalkable = null;
  try {
    const icons = p.getMinimapIcons() || [];
    for (let i = 0; i < icons.length; i++) {
      const ic = icons[i];
      if (!ic || ic.hidden || ic.isCompleted === true || ic.completed === true) continue;
      const ix = Number(ic.gridX);
      const iy = Number(ic.gridY);
      if (!Number.isFinite(ix) || !Number.isFinite(iy) || (ix === 0 && iy === 0)) continue;
      const hay = `${ic.path || ''} ${ic.name || ''} ${ic.iconName || ''}`;
      const isPrimaryBoss =
        PRIMARY_BOSS_MINIMAP_ICON_IDS.has(ic.iconType) ||
        /BossRoomMinimapIcon|BossArenaMinimapIcon|MapBossMinimapIcon|ConquerorsBossActive|UniqueMonsterAlive|BossSummoningLocationActive/i.test(
          hay
        );
      const isLegacyBoss = !isPrimaryBoss && ic.iconType === LEGACY_BOSS_MINIMAP_ICON_ID;
      if (!isPrimaryBoss && !isLegacyBoss) continue;
      if (ic.hasEntity && ic.address && typeof p.minimapIconDone === 'function') {
        try {
          if (p.minimapIconDone(ic.address)) continue;
        } catch (_) {}
      }
      const snapped = selectWalkableMarker(ix, iy, isWalkableFn, maxSnapRadius || 64);
      const hit = {
        gx: snapped.x,
        gy: snapped.y,
        extent: 0,
        size: 1,
        snapped: snapped.snapped,
        walkable: snapped.walkable,
        snapDist: snapped.snapDist,
        pattern: 'BossRoomMinimapIcon',
        label: 'Boss',
      };
      if (isPrimaryBoss) {
        if (snapped.walkable) return hit;
        if (!primaryUnwalkable) primaryUnwalkable = hit;
      } else {
        if (snapped.walkable && !legacyWalkable) legacyWalkable = hit;
        else if (!snapped.walkable && !legacyUnwalkable) legacyUnwalkable = hit;
      }
    }
  } catch (_) {}
  return legacyWalkable || primaryUnwalkable || legacyUnwalkable;
}

const ARENA_TRANSIENT_TTL_MS = 2000;
const ARENA_MISS_TTL_MS = 10000;
const _arenaMatchCache = new Map();

export function clearTgtRadarCache() {
  _arenaMatchCache.clear();
}

if (POE2Cache && typeof POE2Cache.onAreaChange === 'function') {
  POE2Cache.onAreaChange(() => {
    clearTgtRadarCache();
  });
}

onSessionReset(() => {
  clearTgtRadarCache();
});

function collectPointsForPattern(L, keys, rx) {
  const pts = [];
  for (let k = 0; k < keys.length; k++) {
    const tileKey = keys[k];
    if (!rx.test(tileKey)) continue;
    const arr = L[tileKey];
    if (!Array.isArray(arr)) continue;
    for (let i = 0; i < arr.length; i++) {
      const pt = arr[i];
      if (!pt) continue;
      const px = Number.isFinite(pt.gridX) ? pt.gridX : pt.x;
      const py = Number.isFinite(pt.gridY) ? pt.gridY : pt.y;
      if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
      if (px === 0 && py === 0) continue;
      pts.push({ x: px, y: py });
    }
  }
  return pts;
}

function resolveMatchAreaMeta(p, opts, liveArea) {
  let areaId = opts.areaId || liveArea?.areaId || '';
  let areaInst = liveArea?.areaInstance ?? liveArea?.areaHash ?? '';
  if (!areaId && typeof p.getAreaInfo === 'function') {
    try {
      const ai = p.getAreaInfo() || {};
      areaId = ai.areaId || '';
      if (areaInst === '') areaInst = ai.areaInstance ?? ai.areaHash ?? '';
    } catch (_) {}
  }
  return { areaId, areaInst };
}

function resolveAltCluster(a, pts, clusterRadius, isWalkableFn) {
  const minSize = a.singleBeacon ? 1 : 2;
  if ((a.expectedCount || 1) > 1) {
    const clusters = kMeansClusters(pts, a.expectedCount);
    clusters.sort((u, v) => v.size - u.size);
    return clusters.length > 0 && clusters[0].size >= minSize ? clusters[0] : null;
  }
  const cl = densestClusterCenter(pts, clusterRadius, isWalkableFn);
  return cl && cl.size >= minSize ? cl : null;
}

function readTgtLocations(p, useAreaCache) {
  try {
    if (useAreaCache && typeof POE2Cache.getTgtIndexForArea === 'function') {
      const idx = POE2Cache.getTgtIndexForArea(p);
      return idx ? idx.tgt : null;
    }
    return p.getTgtLocations();
  } catch (_) {
    return null;
  }
}

export function matchBossArenaTiles(poe2Arg, optsArg) {
  const { p, opts } = resolvePoe2Arg(poe2Arg, optsArg);
  if (!p || !isInGameMemorySafe(p) || typeof p.getTgtLocations !== 'function') return null;
  const liveRaw = POE2Cache && typeof POE2Cache.getRawPOE2 === 'function' ? POE2Cache.getRawPOE2() : null;
  let liveArea = null;
  const isLiveHost = Boolean(liveRaw && p === liveRaw);
  if (!liveRaw || isLiveHost) {
    if (POE2Cache && POE2Cache.inLoadingTransition) return null;
    liveArea = POE2Cache && typeof POE2Cache.getAreaInfo === 'function' ? POE2Cache.getAreaInfo() : null;
    if (liveArea && liveArea.isLoaded === false) return null;
  }

  const { areaId, areaInst } = resolveMatchAreaMeta(p, opts, liveArea);

  const clusterRadius = opts.clusterRadius || 130;
  const maxSnapRadius = opts.maxSnapRadius || 64;
  const useAreaCache =
    isLiveHost &&
    !opts.isWalkable &&
    opts.bypassCache !== true &&
    typeof POE2Cache.getFrameNumber === 'function' &&
    POE2Cache.getFrameNumber() > 0;
  const areaGen =
    useAreaCache && typeof POE2Cache.getAreaChangeCount === 'function' ? POE2Cache.getAreaChangeCount() : 0;
  const cacheKey = useAreaCache ? `${areaGen}|${areaId}|${areaInst}|${clusterRadius}|${maxSnapRadius}` : '';
  const nowMs = useAreaCache ? Date.now() : 0;
  if (useAreaCache && _arenaMatchCache.has(cacheKey)) {
    const rec = _arenaMatchCache.get(cacheKey);
    const ttl = rec && rec.ttl > 0 ? rec.ttl : ARENA_TRANSIENT_TTL_MS;
    if (rec && (rec.permanent || (nowMs >= rec.at && nowMs - rec.at < ttl))) {
      return rec.value;
    }
  }

  const t = readTgtLocations(p, useAreaCache);
  const hasValidTgt = Boolean(t && t.isValid && t.locations);
  const isWalkableFn =
    typeof opts.isWalkable === 'function'
      ? opts.isWalkable
      : isLiveHost && typeof POE2Cache?.isWalkableCached === 'function'
        ? (x, y) => POE2Cache.isWalkableCached(x, y, p)
        : typeof p.isWalkable === 'function'
          ? (x, y) => p.isWalkable(x, y)
          : null;

  let unwalkableFallback = null;
  let matched = null;
  let tgtKeyCount = 0;

  if (hasValidTgt) {
    const entry = lookupAreaEntry(areaId);
    const alts = buildAlternativesForEntry(entry, areaId);
    const L = t.locations;
    const keys = Object.keys(L);
    tgtKeyCount = keys.length;

    for (let aIdx = 0; aIdx < alts.length; aIdx++) {
      const a = alts[aIdx];
      const rx = getCachedRegex(a.pattern);
      if (!rx) continue;

      const pts = collectPointsForPattern(L, keys, rx);
      if (pts.length === 0) continue;

      const chosen = resolveAltCluster(a, pts, clusterRadius, isWalkableFn);
      if (!chosen) continue;

      const snapped = selectWalkableMarker(chosen.x, chosen.y, isWalkableFn, maxSnapRadius);
      const hit = {
        gx: snapped.x,
        gy: snapped.y,
        extent: chosen.extent,
        size: chosen.size,
        snapped: snapped.snapped,
        walkable: snapped.walkable,
        snapDist: snapped.snapDist,
        pattern: a.pattern,
        label: a.label || 'Boss',
      };
      if (snapped.walkable || !isWalkableFn) {
        matched = hit;
        break;
      }
      if (!unwalkableFallback) unwalkableFallback = hit;
    }
  }

  if (!matched) {
    const iconHit = matchBossRoomMinimapIconFallback(p, isWalkableFn, maxSnapRadius);
    matched = iconHit && iconHit.walkable ? iconHit : unwalkableFallback || iconHit;
  }

  if (useAreaCache) {
    if (_arenaMatchCache.size > 16) _arenaMatchCache.clear();
    _arenaMatchCache.set(cacheKey, {
      value: matched,
      at: nowMs,
      permanent: Boolean(matched && matched.walkable),
      ttl: !matched && hasValidTgt && tgtKeyCount > 0 ? ARENA_MISS_TTL_MS : ARENA_TRANSIENT_TTL_MS,
    });
  }
  return matched;
}

export default {
  TARGETS_DB,
  POE2_1_0_BOSS_ARENA_TGTS,
  POE2_1_0_STAIRS_TGTS,
  getAreaLandmarkBundle,
  matchEntityPoi,
  matchZoneCodeGlob,
  selectWalkableMarker,
  kMeansClusters,
  densestClusterCenter,
  matchBossArenaTiles,
};
