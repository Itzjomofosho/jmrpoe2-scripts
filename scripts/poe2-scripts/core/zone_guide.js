import { LANDMARKS } from '../generated/sx_landmarks.js';

export const ACT_TACTICAL_NOTES = Object.freeze({
  1: Object.freeze({
    act: 1,
    label: 'Act 1',
    rewards:
      'Clearfell (+10% Cold Res), Hunting Grounds (+2 Passives), Freythorn (+30 Spirit), Ogham Farmlands (+2 Passives), Ogham Manor (+20 Life)',
    vendorTip:
      'Check vendors on level up: Movespeed boots (up to 10%), weapon upgrades, flasks at Lvl 4 / 10 / 16 / 23.',
  }),
  2: Object.freeze({
    act: 2,
    label: 'Act 2',
    rewards:
      "Traitor's Passage (Sekhema Trial), Keth (+2 Passives), Valley of the Titans (Charm/Buff choice), Deshar (+2 Passives), Spires of Deshar (+10% Lightning Res)",
    vendorTip:
      'Check vendors on level up: Movespeed boots (up to 15%), Fire/Lightning Res charms, flasks at Lvl 23 / 30 / 40.',
  }),
  3: Object.freeze({
    act: 3,
    label: 'Act 3',
    rewards:
      "Sandswept Marsh (Lesser Jeweller's), Jungle Ruins (+2 Passives), Venom Crypts (Permanent Choice), Azak Bog (+30 Spirit), Jiquani's Machinarium (+10% Fire Res), Aggorat (+2 Passives)",
    vendorTip:
      'Check vendors on level up: Movespeed boots (up to 20%), Fire Res for waterways/Blackjaw, flasks at Lvl 30 / 40 / 50.',
  }),
  4: Object.freeze({
    act: 4,
    label: 'Act 4',
    rewards:
      "Journey's End (+2 Passives), Eye of Hinekora (+5% Max Mana), Halls of the Dead (3x Res/Stat Tattoos), Trial of the Ancestors (+2 Passives), Abandoned Prison (+30% Flask Recovery), Arastas (Evening Bell 3x Exalted)",
    vendorTip:
      'Sail order: Kedge Bay -> Whakapanu -> Abandoned Prison -> Arastas -> Ngakanu. Movespeed boots up to 25%, flasks at Lvl 40 / 50 / 60.',
  }),
  5: Object.freeze({
    act: 5,
    label: 'Act 5',
    rewards: 'Oriath and the Templar estates (PoE2 1.0): follow the quest tracker for permanent rewards.',
    vendorTip: 'Check vendors on level up; flask and movespeed boot upgrades.',
  }),
  6: Object.freeze({
    act: 6,
    label: 'Act 6',
    rewards: 'The Dreams (PoE2 1.0): follow the quest tracker for permanent rewards.',
    vendorTip: 'Check vendors on level up; flask and movespeed boot upgrades.',
  }),
  7: Object.freeze({
    act: 7,
    label: 'Interludes (pre-1.0)',
    rewards:
      'Holten (Wolvenhold +2 Passives), Khari Crossing (+5% Max Life & +2 Passives), Qimah (7-Buff Pillar), Kriar Village (+40 Spirit), Howling Caves (+2 Passives), All Interludes (+2 Passives)',
    vendorTip: 'Movespeed boots cap at 25% in Interludes; flask level requirements cap at Lvl 60.',
  }),
});

const ZONE_GUIDE_RAW = Object.freeze([
  {
    code: 'G1_1',
    act: 1,
    name: 'The Riverbank',
    layout: 'Linear beach east to Miller boss and Clearfell Encampment.',
    compact: 'Kill Bloated Miller -> Clearfell Encampment',
  },
  {
    code: 'G1_2',
    act: 1,
    name: 'Clearfell',
    resist: 'Cold Res (Beira)',
    reward: '+10% Cold Resistance (Beira of the Rotten Pack)',
    layout:
      'Immediate bridge on NW entry splits Beira+Exit on your side vs Mud Burrow across; single bridge puts POIs across.',
    compact: 'Beira (+10% Cold Res) -> Exit Grelwood',
  },
  {
    code: 'G1_3',
    act: 1,
    name: 'Mud Burrow',
    reward: 'Optional Devourer boss (Lvl 2 Skill + Lvl 1 Support)',
    layout: 'Cardinal direction (N/S/E/W) straight from entrance to boss lair.',
    compact: 'Optional boss straight N/S/E/W from entry',
  },
  {
    code: 'G1_4',
    act: 1,
    name: 'The Grelwood',
    layout:
      'Diamond with 4 corner POIs: Grim Tangle WP, Tree of Souls WP, Brambleghast, and Red Vale exit (usually same corner as Brambleghast).',
    compact: 'Diamond 4 POIs: grab Grim Tangle WP -> Red Vale',
  },
  {
    code: 'G1_5',
    act: 1,
    name: 'The Red Vale',
    layout:
      'Spiral perimeter search with wall just offscreen for 3 Obelisk altars (one can spawn central). Kill Rust King -> WP Grim Tangle.',
    compact: 'Spiral perimeter for 3 altars -> Rust King',
  },
  {
    code: 'G1_6',
    act: 1,
    name: 'The Grim Tangle',
    layout: 'Push generally NW (or SW if vertically flipped) to Cemetery of the Eternals.',
    compact: 'Push NW (or SW if flipped) -> Cemetery',
  },
  {
    code: 'G1_7',
    act: 1,
    name: 'Cemetery of the Eternals',
    layout: 'Wall-follow perimeter to unlock both Mausoleum and Tomb checkpoints; exits spawn on opposite sides.',
    compact: 'Wall-follow for Mausoleum + Tomb checkpoints',
  },
  {
    code: 'G1_8',
    act: 1,
    name: 'Mausoleum of the Praetor',
    layout: 'Project a line from entrance through the center tile toward Draven.',
    compact: 'Line through center -> Draven -> Tomb of Consort',
  },
  {
    code: 'G1_9',
    act: 1,
    name: 'Tomb of the Consort',
    layout: 'Follow central corridors toward the northern or central boss chamber for Asinia.',
    compact: 'Central corridors N/center -> Asinia -> Lachlann',
  },
  {
    code: 'G1_10',
    act: 1,
    name: 'Root Hollow',
    resist: 'Chaos / Poison Res (The Rotten Druid)',
    reward: 'Optional Act 1 side cavern (Lvl 15, connected from The Grelwood)',
    layout: 'Linear root cavern off The Grelwood leading directly to The Rotten Druid.',
    compact: 'Side cavern off Grelwood -> The Rotten Druid',
  },
  {
    code: 'G1_11',
    act: 1,
    name: 'Hunting Grounds',
    reward: '+2 Weapon Set Passives (The Crowbell)',
    layout: 'Wall-follow clockwise; giant pit marks Crowbell. Grab Freythorn + Ogham Farmlands WPs on contact.',
    compact: 'Wall-follow CW: Crowbell (+2 Passives) + Freythorn',
  },
  {
    code: 'G1_12',
    act: 1,
    name: 'Freythorn',
    reward: '+30 Spirit + Lvl 4 Spirit Gem (King in the Mists)',
    layout: 'Clear 3 Ritual altars; wisps near the final altar point toward remaining unactivated altars.',
    compact: '3 Rituals (follow wisps) -> King in the Mists (+30 Spirit)',
  },
  {
    code: 'G1_13_1',
    act: 1,
    name: 'Ogham Farmlands',
    reward: "+2 Weapon Set Passives (Una's Lute)",
    layout: "Move SW toward opposite wall for Ogham Village; Una's Lute lies behind the broken caravan tile.",
    compact: "Una's Lute (+2 Passives) behind caravans -> Village",
  },
  {
    code: 'G1_13_2',
    act: 1,
    name: 'Ogham Village',
    reward: "Renly's Tools (Salvage Bench unlock)",
    layout: "Wall-follow north for Executioner; if reached before Renly's Tools, checkpoint back and hug south wall.",
    compact: "North wall -> Executioner; south wall -> Renly's Tools",
  },
  {
    code: 'G1_14',
    act: 1,
    name: 'The Manor Ramparts',
    layout: 'Follow wall clockwise (may flip vertically); optional Gallows on outer N/S wall drops Lvl 1 Support.',
    compact: 'Wall-follow CW -> Ogham Manor',
  },
  {
    code: 'G1_15',
    act: 1,
    name: 'Ogham Manor',
    resist: 'Cold Res (Count Geonor)',
    reward: '+20 Maximum Life (Candlemass)',
    layout: 'Find the central bridge on each floor; Floor 1 pushes NE, Floors 2 & 3 reverse previous floor direction.',
    compact: 'Candlemass (+20 Life); Prep Cold Res for Geonor',
  },

  {
    code: 'G2_1',
    act: 2,
    name: 'Vastiri Outskirts',
    layout: 'Rough Z-shape toward SW or SE corner. Fight Rathbreaker from cliff tip to avoid hyena spears.',
    compact: 'Z-shape -> Rathbreaker (fight on cliff tip)',
  },
  {
    code: 'G2_10_1',
    act: 2,
    name: 'Mawdun Quarry',
    layout: 'Rough Z-shape along outer wall to Mawdun Mine.',
    compact: 'Wall-follow Z-shape -> Mawdun Mine',
  },
  {
    code: 'G2_10_2',
    act: 2,
    name: 'Mawdun Mine',
    resist: 'Fire Res (Rudja mines)',
    layout: 'Push straight north from entrance to Rudja; watch floor explosive mines.',
    compact: 'Prep Fire Res; push N -> Rudja -> Traitor Passage',
  },
  {
    code: 'G2_2',
    act: 2,
    name: "Traitor's Passage",
    reward: 'Trial of the Sekhemas Unlock (Balbala)',
    layout: 'Follow Decree of Imprisonment wall pages to Balbala, then head opposite direction for Halani Gates.',
    compact: 'Follow wall pages -> Balbala (Sekhema Unlock)',
  },
  {
    code: 'G2_3',
    act: 2,
    name: 'The Halani Gates',
    resist: 'Lightning Res + Topaz Charm (Jamanra)',
    layout: 'Push directly to opposite corner from entrance.',
    compact: 'Prep Lightning Res/Topaz Charm -> opposite corner',
  },
  {
    code: 'G2_4_1',
    act: 2,
    name: 'Keth',
    reward: '+2 Weapon Set Passives (Kabala)',
    layout:
      'Wall-follow CW; buried round-head ruin marks Kabala. If exit found first, checkpoint to entry and reverse.',
    compact: 'Wall-follow CW -> Kabala (+2 Passives) -> Lost City',
  },
  {
    code: 'G2_4_2',
    act: 2,
    name: 'The Lost City',
    layout: 'Diamond of rectangles linked by corner bridges; optional sarcophagus holds Lvl 6/7 Skill Gem.',
    compact: 'Follow corner bridges -> Buried Shrines',
  },
  {
    code: 'G2_4_3',
    act: 2,
    name: 'Buried Shrines',
    layout: 'Bridge axis points to boss (S->N bridge: boss N; N->S bridge: boss W). Elemental Offering drops res ring.',
    compact: 'Bridge direction -> Boss; optional Element Offering ring',
  },
  {
    code: 'G2_5_1',
    act: 2,
    name: 'Mastodon Badlands',
    layout: 'Follow wall opposite the Waypoint for Lightless Passage and Bone Pits.',
    compact: 'Opposite wall from WP -> Lightless Passage / Bone Pits',
  },
  {
    code: 'Abyss_Intro',
    act: 2,
    name: 'Lightless Passage',
    layout: 'Well of Souls is always top-left.',
    compact: 'Head NW (top-left) -> Well of Souls',
  },
  {
    code: 'G2_5_2',
    act: 2,
    name: 'The Bone Pits',
    layout: 'Bone Arch near zone entrance points straight toward the boss arena.',
    compact: 'Follow Bone Arch pointer -> Boss',
  },
  {
    code: 'G2_6',
    act: 2,
    name: 'Valley of the Titans',
    reward: '+1 Charm Slot / Medallion Permanent Choice',
    layout: 'Wall-follow for the 3 Ancient Seals and Medallion Altar (3rd seal can spawn central).',
    compact: '3 Seals + Medallion Altar -> Titan Grotto',
  },
  {
    code: 'G2_7',
    act: 2,
    name: 'The Titan Grotto',
    layout: 'Follow entrance bridge direction across rectangle to Zalmarath. Hug 12 o-clock P1 and 3 o-clock P2.',
    compact: 'Follow bridge axis -> Zalmarath (12h P1 / 3h P2)',
  },
  {
    code: 'G2_8',
    act: 2,
    name: 'Deshar',
    reward: '+2 Weapon Set Passives (Final Letter)',
    layout: 'Final Letter spawns on outer edge of a central building; exit sits at far edge of 2nd building block.',
    compact: 'Final Letter (+2 Passives) -> Path of Mourning',
  },
  {
    code: 'G2_9_1',
    act: 2,
    name: 'Path of Mourning',
    layout: 'Push to opposite corner using 3-bridge zigzag sweeps (E -> NE -> SE).',
    compact: 'Push opposite corner across bridges -> Spires',
  },
  {
    code: 'G2_9_2',
    act: 2,
    name: 'The Spires of Deshar',
    reward: '+10% Lightning Resistance (Sisters of Garukhan)',
    layout: 'Check G-shaped dead-end tile for Sisters of Garukhan shrine before killing Tor Gul.',
    compact: 'Sisters (+10% Light Res) in G-tile -> Tor Gul',
  },
  {
    code: 'G2_12_1',
    act: 2,
    name: 'The Dreadnought',
    layout: 'Push steadily NW across narrow carts; watch flanking jumpers.',
    compact: 'Push NW carefully (narrow bridges) -> Vanguard',
  },
  {
    code: 'G2_12_2',
    act: 2,
    name: 'Dreadnought Vanguard',
    resist: 'Lightning Res (Jamanra Act 2 Boss)',
    layout: 'Push NW to Jamanra, the Abomination; stack Lightning Res and Topaz Charm.',
    compact: 'Prep Lightning Res -> Jamanra Act 2 Finale',
  },

  {
    code: 'G3_1',
    act: 3,
    name: 'Sandswept Marsh',
    reward: "Lesser Jeweller's Orb (Orok Campfire) + Lvl 9 Skill (Rootdredge)",
    layout: 'Rootdredge spawns central swamp; Azak/Orok Campfire sits N or S of Ziggurat exit.',
    compact: "Orok Campfire (Lesser Jeweller's) -> Ziggurat",
  },
  {
    code: 'G3_3',
    act: 3,
    name: 'Jungle Ruins',
    reward: '+2 Weapon Set Passives (Mighty Silverfist)',
    layout: 'Infested Barrens on opposite wall; Silverfist in upper third/center; grab Venom Crypts WP on contact.',
    compact: 'Silverfist (+2 Passives) + Venom WP -> Barrens',
  },
  {
    code: 'G3_2_1',
    act: 3,
    name: 'Infested Barrens',
    layout: 'All exits (Azak Bog, Chimeral Wetlands, Matlan Waterways) lie on the outer perimeter; wall-follow.',
    compact: 'Wall-follow perimeter for Bog / Wetlands / Waterways',
  },
  {
    code: 'G3_7',
    act: 3,
    name: 'The Azak Bog',
    resist: 'Fire Res (Ignagduk)',
    reward: '+30 Spirit + Lvl 10 Spirit Gem (Ignagduk)',
    layout: 'Boss arena usually spawns in the NE quarter of the bog.',
    compact: 'Push NE -> Ignagduk (+30 Spirit; Fire Res)',
  },
  {
    code: 'G3_4',
    act: 3,
    name: 'The Venom Crypts',
    reward: 'Venom Draught Permanent Choice (Servi)',
    layout: 'Edge spawns place Corpse in center (follow opposite wall); otherwise check corners.',
    compact: 'Find Corpse Vial -> turn in to Servi (Perm Buff)',
  },
  {
    code: 'G3_5',
    act: 3,
    name: 'Chimeral Wetlands',
    reward: 'Trial of Chaos Unlock (Xyclucian)',
    layout: 'Wall-follow right: Temple of Chaos faces down (top wall), Jiquani Machinarium faces left (right wall).',
    compact: 'Wall-follow R -> Chaos WP + Jiquani Machinarium',
  },
  {
    code: 'G3_6_1',
    act: 3,
    name: "Jiquani's Machinarium",
    resist: 'Fire Res (Blackjaw)',
    reward: '+10% Fire Resistance (Blackjaw)',
    layout: 'Collect Small Soul Cores for generators; Blackjaw arena is on the far left or far right wing.',
    compact: 'Blackjaw far L/R (+10% Fire Res) -> Sanctum',
  },
  {
    code: 'G3_6_2',
    act: 3,
    name: "Jiquani's Sanctum",
    layout: 'Power both Medium Soul Core generators, then checkpoint to entrance for Zicoatl boss.',
    compact: '2 Soul Core generators -> Checkpoint start -> Boss',
  },
  {
    code: 'G3_2_2',
    act: 3,
    name: 'The Matlan Waterways',
    resist: 'Fire Res',
    layout: 'Pull sequential canal levers to reach final drain lever, then TP to Ziggurat -> Drowned City.',
    compact: 'Prep Fire Res -> pull canal levers -> Drowned City',
  },
  {
    code: 'G3_8',
    act: 3,
    name: 'The Drowned City',
    layout:
      'Grab start WP; push NE to wall, SE past ambush square, then SE/NE to Apex of Filth (grab Molten Vault WP).',
    compact: 'NE -> SE ambush -> Apex of Filth (tag Molten WP)',
  },
  {
    code: 'G3_9',
    act: 3,
    name: 'The Molten Vault',
    resist: 'Fire Res (Mektul lava timer)',
    reward: 'Reforging Bench Unlock (Mektul)',
    layout: 'NW to lava lever, NE across bridges, then SE along far wall to Mektul DPS check.',
    compact: 'Optional Reforge Bench (Fire Res + DPS check)',
  },
  {
    code: 'G3_11',
    act: 3,
    name: 'Apex of Filth',
    layout: 'Push NE/NW past central grand arch, turn left then right to Queen of Filth.',
    compact: 'Past big arch L -> R -> Queen of Filth -> Kopec',
  },
  {
    code: 'G3_12',
    act: 3,
    name: 'Temple of Kopec',
    resist: 'Fire / Lightning Res (Ketzuli)',
    layout: 'Triangle floors with stairs tucked in a corner (exit icon reveals close up); hug shadow pillars.',
    compact: 'Check triangle corners closely -> Ketzuli',
  },
  {
    code: 'G3_14',
    act: 3,
    name: 'Utzaal',
    layout: 'Mirrors Drowned City: NE to wall, SE to Viper Napuatzi boss arena, then SE/NE to Aggorat.',
    compact: 'Prep Chaos/Poison Res -> Viper Napuatzi -> Aggorat',
  },
  {
    code: 'G3_16',
    act: 3,
    name: 'Aggorat',
    reward: '+2 Weapon Set Passives (Sacrificial Heart)',
    layout:
      'Pass praying plaza arch to 2nd half for Sacrificial Heart altar; Black Chambers exit is diagonal from plaza.',
    compact: 'Sacrificial Heart (+2 Passives) -> Black Chambers',
  },
  {
    code: 'G3_17',
    act: 3,
    name: 'The Black Chambers',
    resist: 'Fire / Cold / Lightning Res (Doryani)',
    layout: 'Cross first water bridge L or R, continue same side for 2nd bridge, follow raised bridges to Doryani.',
    compact: 'Follow floating bridges -> Doryani Act 3 Finale',
  },

  {
    code: 'G4_1_1',
    act: 4,
    name: 'Isle of Kin',
    layout: 'Head opposite the dock until hitting outer wall, then wall-follow to Volcanic Warrens.',
    compact: 'Opposite dock -> wall-follow -> Volcanic Warrens',
  },
  {
    code: 'G4_1_2',
    act: 4,
    name: 'Volcanic Warrens',
    layout: 'Linear winding caldera straight to the boss at the far end.',
    compact: 'Winding path to far end boss -> Sail Arastas',
  },
  {
    code: 'G4_2_1',
    act: 4,
    name: 'Kedge Bay',
    layout: 'Follow shoreline path directly to Journey End.',
    compact: "Follow coast -> Journey's End",
  },
  {
    code: 'G4_2_2',
    act: 4,
    name: "Journey's End",
    reward: '+2 Weapon Set Passives (Tujen)',
    layout: 'Follow winding trail to end, then checkpoint to start for Omniphobia encounter.',
    compact: 'End -> Checkpoint start (Omniphobia) -> +2 Passives',
  },
  {
    code: 'G4_3_1',
    act: 4,
    name: 'Whakapanu Island',
    reward: 'Shark Fin Permanent Choice (Kaimana)',
    layout: 'Strong XP density; kill Great White One for Shark Fin quest item, exit to Singing Caverns.',
    compact: 'Great White One (Shark Fin) -> Singing Caverns',
  },
  {
    code: 'G4_3_2',
    act: 4,
    name: 'Singing Caverns',
    reward: 'Beckoning Clam (Pearlescent Amulet at Rog)',
    layout: 'Grab Beckoning Clam along main route, kill boss, sail to Abandoned Prison.',
    compact: 'Beckoning Clam (Rog Amulet) -> Boss -> Prison',
  },
  {
    code: 'G4_4_1',
    act: 4,
    name: 'Eye of Hinekora',
    reward: '+5% Increased Maximum Mana (Navali)',
    layout: 'Claim Navali +5% Max Mana blessing before exiting to Halls of the Dead.',
    compact: 'Navali (+5% Max Mana) -> Halls of the Dead',
  },
  {
    code: 'G4_4_2',
    act: 4,
    name: 'Halls of the Dead',
    reward: '3x Resistance / Attribute Tattoos',
    layout: 'Linear crypt; interact with all 3 Tattoo altars before Trial of the Ancestors.',
    compact: 'Grab all 3 Res/Stat Tattoos -> ToTA',
  },
  {
    code: 'G4_4_3',
    act: 4,
    name: 'Trial of the Ancestors',
    reward: '+2 Weapon Set Passives',
    layout: 'Complete trial encounter for +2 Passives then sail to next island.',
    compact: 'Trial reward (+2 Passives) -> next island',
  },
  {
    code: 'G4_5_1',
    act: 4,
    name: 'Abandoned Prison',
    reward: '+30% Life / Mana Flask Recovery (Goddess of Justice)',
    layout: 'Locate Goddess of Justice Chapel Shrine for permanent flask recovery before Solitary Confinement.',
    compact: 'Chapel Shrine (+30% Flask) -> Solitary Confinement',
  },
  {
    code: 'G4_5_2',
    act: 4,
    name: 'Solitary Confinement',
    layout: 'Follow the seawall hit by crashing waves directly to the boss.',
    compact: 'Hug wave-hit seawall -> Boss',
  },
  {
    code: 'G4_7',
    act: 4,
    name: 'Shrike Island',
    layout: 'Linear ridge straight forward to boss.',
    compact: 'Linear push forward -> Boss',
  },
  {
    code: 'G4_8b',
    act: 4,
    name: 'Arastas',
    reward: '3x Exalted Orbs (Evening Bell)',
    layout: 'Leave town square, hug top wall for Evening Bell, follow coastal ridge through town to boss & Excavation.',
    compact: 'Top wall Evening Bell (3x Exalt) -> Excavation',
  },
  {
    code: 'G4_10',
    act: 4,
    name: 'The Excavation',
    layout: 'Pick one perimeter wall and follow it all the way to the boss; then sail to Ngakanu.',
    compact: 'Follow single wall -> Boss -> Sail Ngakanu',
  },
  {
    code: 'G4_11_1a',
    act: 4,
    name: 'Ngakanu',
    layout: 'Exit main hall and follow outer wall to Heart of the Tribe.',
    compact: 'Leave hall -> wall-follow -> Heart of the Tribe',
  },
  {
    code: 'G4_11_2',
    act: 4,
    name: 'Heart of the Tribe',
    layout: 'Push north; checkpoints mark dead-end forks so backtrack at checkpoints until Tavakai.',
    compact: 'Push N (backtrack at checkpoints) -> Tavakai Finale',
  },
  {
    code: 'G4_13',
    act: 4,
    name: "Plunder's Point",
    layout: 'Optional Expedition island.',
    compact: 'Optional Expedition encounter',
  },

  {
    code: 'G5_town',
    act: 5,
    name: 'The Hideaway',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_1',
    act: 5,
    name: 'Oriath Harbour',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_2',
    act: 5,
    name: 'Slums of Theopolis',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_3_1',
    act: 5,
    name: 'The Cisterns',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_4',
    act: 5,
    name: 'Den of Pleasure',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_5',
    act: 5,
    name: 'Plaza of Patrons',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_6',
    act: 5,
    name: 'The Grand Arena',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_7',
    act: 5,
    name: 'Eternal Pantheon',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_8_1',
    act: 5,
    name: 'The Hallowed Tombs',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_8_2',
    act: 5,
    name: 'Blighted Crypt',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_9',
    act: 5,
    name: 'Gardens of Cecilia',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_10',
    act: 5,
    name: 'Fallen Estates',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_11',
    act: 5,
    name: 'Estate of the High Templar',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_12',
    act: 5,
    name: 'The Undercroft',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_13',
    act: 5,
    name: 'Cradle of the Nine',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_14',
    act: 5,
    name: 'The Procession Hall',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_15',
    act: 5,
    name: 'Noble Terraces',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G5_16',
    act: 5,
    name: 'Square of the Saviour',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G6_town',
    act: 6,
    name: 'All That Remains',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G6_1',
    act: 6,
    name: 'Corrupted Expanse',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G6_2',
    act: 6,
    name: "Asala's Dream",
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G6_3',
    act: 6,
    name: "Doryani's Dream",
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G6_4',
    act: 6,
    name: "Tavakai's Dream",
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G6_5',
    act: 6,
    name: "Oriana's Dream",
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G6_6_1',
    act: 6,
    name: 'Domain of the Beast',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },
  {
    code: 'G6_6_2',
    act: 6,
    name: 'Nexus of Nightmare',
    layout: 'Follow the quest tracker; landmarks come from generated/sx_landmarks.js.',
    compact: 'Quest tracker -> next area',
  },

  {
    code: 'P1_Town',
    act: 7,
    legacy: true,
    name: 'Curse of Holten',
    reward: 'Wolvenhold (+2 Passives) & Ferryman Greater Runes',
    layout: 'Interlude I hub: clear Holten & Wolvenhold for +2 Passives.',
    compact: 'Interlude I: Wolvenhold (+2 Passives) + Ferryman',
  },
  {
    code: 'P1_1',
    act: 7,
    legacy: true,
    name: 'Scorched Farmlands',
    layout: 'Follow main burnt road through hamlet bosses (Isolde & Heldra) toward Stones of Serle.',
    compact: 'Road -> Hamlet Bosses -> Stones of Serle',
  },
  {
    code: 'P1_2',
    act: 7,
    legacy: true,
    name: 'Stones of Serle',
    layout: 'Activate the Runed Megaliths to unlock the Ritual Clearing boss, then return to Farmlands / Blackwood.',
    compact: 'Megaliths -> Ritual Clearing Boss -> Blackwood',
  },
  {
    code: 'P1_3',
    act: 7,
    legacy: true,
    name: 'The Blackwood',
    layout: 'Follow forest path & watch for Omen Altars on the way to Holten.',
    compact: 'Forest path -> Holten',
  },
  {
    code: 'P1_4',
    act: 7,
    legacy: true,
    name: 'Holten',
    reward: 'Soul Ferryman (Sells Greater Runes)',
    layout: 'Check Chapel bosses & dock transition for Soul Ferryman (rune vendor), then enter Wolvenhold.',
    compact: 'Chapel Bosses + Ferryman (Runes) -> Wolvenhold',
  },
  {
    code: 'P1_5',
    act: 7,
    legacy: true,
    name: 'Wolvenhold',
    reward: '+2 Passive Skill Points',
    layout: 'Clear Wolvenhold prison bossroom for +2 Passives, then push to Holten Estate.',
    compact: 'Prison Boss (+2 Passives) -> Holten Estate',
  },
  {
    code: 'P1_6',
    act: 7,
    legacy: true,
    name: 'Holten Estate',
    layout: 'Follow derelict stairs to the Estate finale boss.',
    compact: 'Estate Stairs -> Interlude I Boss',
  },
  {
    code: 'P2_Town',
    act: 7,
    legacy: true,
    name: 'The Stolen Barya',
    reward: 'Khari Crossing (+5% Max Life & +2 Passives) & Qimah (7-Buff Choice)',
    layout: 'Interlude II hub: Skullmaw Stairway (+5% Life), Worm & Scorpion (+2 Passives), Qimah Pillars.',
    compact: 'Interlude II: Khari (+5% Life/+2 Passives) + Qimah',
  },
  {
    code: 'P2_1',
    act: 7,
    legacy: true,
    name: 'The Khari Crossing',
    reward: '+5% Max Life (Skullmaw) & +2 Passives (Bosses)',
    layout: 'Grab Skullmaw / Forge landmark & Salt Waste twin bosses (+2 Passives), then exit to Pools of Khatal.',
    compact: 'Forge (+5% Life) + Twin Bosses (+2 Passives) -> Pools of Khatal',
  },
  {
    code: 'P2_2',
    act: 7,
    legacy: true,
    name: 'Pools of Khatal',
    layout: 'Traverse pools and archive exit toward Sel Khari Sanctuary.',
    compact: 'Pools -> Sel Khari Sanctuary',
  },
  {
    code: 'P2_3',
    act: 7,
    legacy: true,
    name: 'Sel Khari Sanctuary',
    layout: 'Check 2 Seal Pillar loot rooms & sanctuary bossroom before continuing to River Barrens.',
    compact: '2 Seal Pillars + Boss -> River Barrens',
  },
  {
    code: 'P2_4',
    act: 7,
    legacy: true,
    name: 'River Barrens',
    layout: 'Follow river banks toward The Galai Gates entrance.',
    compact: 'River banks -> The Galai Gates',
  },
  {
    code: 'P2_5',
    act: 7,
    legacy: true,
    name: 'The Galai Gates',
    layout: 'Breach the outer gates to reach Qimah.',
    compact: 'Push through Gates -> Qimah',
  },
  {
    code: 'P2_6',
    act: 7,
    legacy: true,
    name: 'Qimah',
    reward: 'Seven Pillars Permanent Buff Choice',
    layout: 'Pick your Seven Pillars permanent buff (XP/Res/Attrs/Defences) before entering Qimah Reservoir.',
    compact: 'Seven Pillars Buff -> Qimah Reservoir',
  },
  {
    code: 'P2_7',
    act: 7,
    legacy: true,
    name: 'Qimah Reservoir',
    layout: 'Clear reservoir bossroom (Azmadi, the Faridun Prince - watch 60% Omnislash).',
    compact: 'Bossroom -> Azmadi (Interlude II Finale)',
  },
  {
    code: 'P3_Town',
    act: 7,
    legacy: true,
    name: "Doryani's Contingency",
    reward: 'Kriar Village (+40 Spirit), Howling Caves (+2 Passives), Kriar Peaks (Elder Maddox Unique)',
    layout: 'Interlude III hub: grab +40 Spirit in Kriar Village, +2 Passives in Howling Caves, Unique at Maddox.',
    compact: 'Interlude III: +40 Spirit, +2 Passives, Maddox Unique',
  },
  {
    code: 'P3_1',
    act: 7,
    legacy: true,
    name: 'Ashen Forest',
    layout: 'Cut through burned jungle directly to Kriar Village.',
    compact: 'Jungle path -> Kriar Village',
  },
  {
    code: 'P3_2',
    act: 7,
    legacy: true,
    name: 'Kriar Village',
    reward: '+40 Spirit (Lythara)',
    layout: 'Defeat Lythara, the Wayward Spear for +40 permanent Spirit, then head to Glacial Tarn.',
    compact: 'Lythara Boss (+40 Spirit) -> Glacial Tarn',
  },
  {
    code: 'P3_3',
    act: 7,
    legacy: true,
    name: 'Glacial Tarn',
    layout: 'Explore icy coves and Tarn bossroom en route to Howling Caves.',
    compact: 'Tarn Bossroom -> Howling Caves',
  },
  {
    code: 'P3_4',
    act: 7,
    legacy: true,
    name: 'Howling Caves',
    reward: '+2 Passive Skill Points',
    layout: 'Defeat the Yeti boss inside the cave bossroom for +2 Passives, then climb to Kriar Peaks.',
    compact: 'Cave Boss (+2 Passives) -> Kriar Peaks',
  },
  {
    code: 'P3_5',
    act: 7,
    legacy: true,
    name: 'Kriar Peaks',
    reward: 'Elder Maddox (Free Unique Choice)',
    layout: 'Find Elder Maddox for a free Unique item before descending into Etched Ravine.',
    compact: 'Elder Maddox (Free Unique) -> Etched Ravine',
  },
  {
    code: 'P3_6',
    act: 7,
    legacy: true,
    name: 'Etched Ravine',
    layout: 'Push along ravine cliffs through bossroom into The Cuachic Vault.',
    compact: 'Ravine Boss -> The Cuachic Vault',
  },
  {
    code: 'P3_7',
    act: 7,
    legacy: true,
    name: 'The Cuachic Vault',
    layout: 'Clear Blood Vault bossroom to complete Interlude III and unlock Endgame Atlas.',
    compact: 'Blood Vault Boss -> Endgame Atlas',
  },
]);

export const ZONE_GUIDE_BY_CODE = Object.freeze(
  ZONE_GUIDE_RAW.reduce((acc, entry) => {
    acc[entry.code.toLowerCase()] = Object.freeze(entry);
    return acc;
  }, {})
);

const ZONE_GUIDE_BY_NAME = Object.freeze(
  ZONE_GUIDE_RAW.reduce((acc, entry) => {
    const k = entry.name.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (k) acc[k] = Object.freeze(entry);
    return acc;
  }, {})
);

function _inferActNumber(areaCode, areaName) {
  const code = String(areaCode || '')
    .trim()
    .toLowerCase();
  if (/^g1_|^act1\b/.test(code)) return 1;
  if (/^g2_|^abyss_intro$|^act2\b/.test(code)) return 2;
  if (/^g3_|^act3\b/.test(code)) return 3;
  if (/^g4_|^act4\b/.test(code)) return 4;
  if (/^g5_|^act5\b/.test(code)) return 5;
  if (/^g6_|^act6\b/.test(code)) return 6;
  if (/^p[123]_/.test(code)) return 7;
  const nm = String(areaName || '').toLowerCase();
  if (nm.includes('interlude')) return 7;
  return 0;
}

export function getActGuide(actNumOrLabel) {
  let n = Number(actNumOrLabel);
  if (!Number.isFinite(n)) {
    const s = String(actNumOrLabel || '').toLowerCase();
    if (s.includes('interlude')) n = 7;
    else {
      const m = s.match(/(\d+)/);
      n = m ? Number(m[1]) : 0;
    }
  }
  return ACT_TACTICAL_NOTES[n] || null;
}

const _landmarkTextCache = new Map();

export function getZoneLandmarkText(code) {
  const key = String(code || '');
  if (!key) return '';
  let t = _landmarkTextCache.get(key);
  if (t !== undefined) return t;
  const labels = [];
  const rows = Object.prototype.hasOwnProperty.call(LANDMARKS, key) ? LANDMARKS[key] : null;
  if (Array.isArray(rows)) {
    for (let i = 0; i < rows.length && labels.length < 8; i++) {
      const lbl = String((rows[i] && rows[i][3]) || '').trim();
      if (lbl && labels.indexOf(lbl) < 0) labels.push(lbl);
    }
  }
  t = labels.length > 0 ? 'Landmarks: ' + labels.join(', ') : '';
  if (_landmarkTextCache.size >= 256) _landmarkTextCache.clear();
  _landmarkTextCache.set(key, t);
  return t;
}

export function getZoneGuide(areaOrId) {
  if (!areaOrId) return null;
  const isStr = typeof areaOrId === 'string';
  const rawCode = isStr ? areaOrId : String(areaOrId.areaId || '');
  const rawName = isStr ? '' : String(areaOrId.areaName || areaOrId.name || '');
  const codeKey = rawCode.trim().toLowerCase();
  const nameKey = (rawName || rawCode)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

  let matched =
    codeKey && Object.prototype.hasOwnProperty.call(ZONE_GUIDE_BY_CODE, codeKey) ? ZONE_GUIDE_BY_CODE[codeKey] : null;
  let matchedBy = matched ? 'code' : '';
  if (!matched && nameKey && Object.prototype.hasOwnProperty.call(ZONE_GUIDE_BY_NAME, nameKey)) {
    matched = ZONE_GUIDE_BY_NAME[nameKey];
    matchedBy = 'name';
  }

  if (matched) {
    const actNote = ACT_TACTICAL_NOTES[matched.act] || null;
    const actLabel = actNote ? actNote.label : `Act ${matched.act}`;
    return {
      matchedBy,
      zoneCode: matched.code,
      zoneName: matched.name,
      act: matched.act,
      actLabel,
      resistHint: matched.resist || '',
      rewardHint: matched.reward || '',
      layoutTip: matched.layout || '',
      compactHint: matched.compact || matched.layout || '',
      vendorTip: actNote ? actNote.vendorTip : '',
      legacy: matched.legacy === true,
      landmarkText: getZoneLandmarkText(matched.code),
    };
  }

  const actNum = (!isStr && Number(areaOrId.act)) || _inferActNumber(rawCode, rawName);
  const actNote = actNum ? ACT_TACTICAL_NOTES[actNum] : null;
  if (!actNote) return null;
  return {
    matchedBy: 'act',
    zoneCode: rawCode,
    zoneName: rawName || actNote.label,
    act: actNote.act,
    actLabel: actNote.label,
    resistHint: '',
    rewardHint: actNote.rewards,
    layoutTip: actNote.vendorTip,
    compactHint: '',
    vendorTip: actNote.vendorTip,
  };
}

const _ZONE_GLOB_RX_CACHE = new Map();

export function matchZoneCodeGlob(pattern, zoneCode, opts = null) {
  if (typeof pattern !== 'string' || typeof zoneCode !== 'string') return false;
  const ignoreCase = Boolean(opts && opts.ignoreCase);
  const key = `${ignoreCase ? 'i:' : 's:'}${pattern}`;
  let rx = _ZONE_GLOB_RX_CACHE.get(key);
  if (!rx) {
    const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
    rx = new RegExp(`^${escaped}$`, ignoreCase ? 'i' : '');
    if (_ZONE_GLOB_RX_CACHE.size >= 512) _ZONE_GLOB_RX_CACHE.clear();
    _ZONE_GLOB_RX_CACHE.set(key, rx);
  }
  return rx.test(zoneCode);
}

const UNIQUE_FLOOR_TRANSITION_RX = /^unique([A-Za-z]?\d+)$/;

export function parseUniqueFloorTransitionPair(tagOrName) {
  if (typeof tagOrName !== 'string') return null;
  const trimmed = tagOrName.trim();
  const m = UNIQUE_FLOOR_TRANSITION_RX.exec(trimmed);
  if (!m) return null;
  const key = m[1];
  const letter = /^[A-Za-z]/.test(key) ? key[0] : '';
  const floor = parseInt(letter ? key.slice(1) : key, 10);
  if (!Number.isFinite(floor)) return null;
  return { key, letter, floor };
}

export const ZONE_GUIDE_COUNT = ZONE_GUIDE_RAW.length;
export default {
  getZoneGuide,
  getActGuide,
  matchZoneCodeGlob,
  parseUniqueFloorTransitionPair,
  ACT_TACTICAL_NOTES,
  ZONE_GUIDE_BY_CODE,
  ZONE_GUIDE_COUNT,
};
