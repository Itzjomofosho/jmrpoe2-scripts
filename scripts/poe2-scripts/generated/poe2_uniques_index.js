
export const UNIQUE_CATALOG_SIZE = 517;
export const UNIQUE_NAME_COUNT = 509;

export const UNIQUES_BY_BASE_TYPE = Object.freeze({
  "Abyssal Signet": Object.freeze(["Grip of Kulemak"]),
  "Amber Amulet": Object.freeze(["Xoph's Blood", "The Anvil"]),
  "Amethyst Charm": Object.freeze(["Forsaken Bangle"]),
  "Amethyst Ring": Object.freeze(["Ming's Heart", "Blackflame", "Original Sin"]),
  "Antidote Charm": Object.freeze(["Arakaali's Gift"]),
  "Azure Amulet": Object.freeze(["The Everlasting Gaze", "Ungil's Harmony"]),
  "Bloodstone Amulet": Object.freeze(["Defiance of Destiny", "Carnage Heart"]),
  "Diamond": Object.freeze(["Megalomaniac", "From Nothing", "Controlled Metamorphosis", "Prism of Belief", "The Adorned", "Heart of the Well", "Flesh Crucible", "Voices"]),
  "Double Belt": Object.freeze(["Bijouborne"]),
  "Dousing Charm": Object.freeze(["Beira's Anguish"]),
  "Emerald": Object.freeze(["Grand Spectrum"]),
  "Emerald Ring": Object.freeze(["Death Rush", "Thief's Torment"]),
  "Fine Belt": Object.freeze(["Darkness Enthroned", "Shavronne's Satchel"]),
  "Gold Amulet": Object.freeze(["Igniferis", "Idol of Uldurn"]),
  "Gold Ring": Object.freeze(["Andvarius", "Ventor's Gamble", "Perandus Seal"]),
  "Golden Charm": Object.freeze(["Rite of Passage"]),
  "Grounding Charm": Object.freeze(["The Black Cat"]),
  "Heavy Belt": Object.freeze(["Headhunter", "Zerphi's Genesis", "Mageblood"]),
  "Iron Ring": Object.freeze(["Blackheart"]),
  "Jade Amulet": Object.freeze(["Choir of the Storm", "The Pandemonius"]),
  "Lapis Amulet": Object.freeze(["Stone of Lazhwar", "Eye of Chayula"]),
  "Lazuli Ring": Object.freeze(["Doedre's Damning", "Seed of Cataclysm", "Glowswarm"]),
  "Linen Belt": Object.freeze(["Keelhaul", "Birthright Buckle", "Byrnabas"]),
  "Long Belt": Object.freeze(["Ryslatha's Coil", "Coward's Legacy"]),
  "Pearl Ring": Object.freeze(["Heartbound Loop", "Snakepit"]),
  "Plate Belt": Object.freeze(["Goregirdle", "Waistgate"]),
  "Prismatic Ring": Object.freeze(["The Taming"]),
  "Rawhide Belt": Object.freeze(["Meginord's Girdle", "Midnight Braid"]),
  "Ring": Object.freeze(["Kalandra's Touch"]),
  "Ruby": Object.freeze(["Grand Spectrum"]),
  "Ruby Charm": Object.freeze(["Ngamahu's Chosen"]),
  "Ruby Ring": Object.freeze(["Cracklecreep", "Blistering Bond"]),
  "Sapphire": Object.freeze(["Grand Spectrum"]),
  "Sapphire Charm": Object.freeze(["Breath of the Mountains"]),
  "Sapphire Ring": Object.freeze(["Dream Fragments", "Polcirkeln", "Whisper of the Brotherhood"]),
  "Silk Robe": Object.freeze(["Temporalis"]),
  "Silver Charm": Object.freeze(["The Fall of the Axe"]),
  "Solar Amulet": Object.freeze(["Beacon of Azis", "Fireflower"]),
  "Staunching Charm": Object.freeze(["Sanguis Heroum"]),
  "Stellar Amulet": Object.freeze(["Astramentis", "Fixation of Yix"]),
  "Stone Charm": Object.freeze(["For Utopia"]),
  "Thawing Charm": Object.freeze(["Nascent Hope"]),
  "Time-Lost Diamond": Object.freeze(["Against the Darkness", "Heroic Tragedy", "Undying Hate"]),
  "Topaz Charm": Object.freeze(["Valako's Roar"]),
  "Topaz Ring": Object.freeze(["Call of the Brotherhood", "The Burrower"]),
  "Utility Belt": Object.freeze(["Ingenuity"]),
  "Wide Belt": Object.freeze(["Soul Tether", "Molten Tenet"]),
});

const _baseTypeLowMap = Object.create(null);
for (const [bt, list] of Object.entries(UNIQUES_BY_BASE_TYPE)) {
  _baseTypeLowMap[bt.toLowerCase()] = list;
}

const ITEM_CLASS_ALIASES = Object.freeze({
  focus: 'Focii',
  focii: 'Focii',
  utilityflask: 'Charm',
  charm: 'Charm',
  lifeflask: 'Flask',
  manaflask: 'Flask',
  flask: 'Flask',
  buckler: 'Shield',
  towershield: 'Shield',
  crestshield: 'Shield',
  shield: 'Shield',
  onehandmace: 'Mace',
  twohandmace: 'Mace',
  mace: 'Mace',
  onehandsword: 'Sword',
  twohandsword: 'Sword',
  sword: 'Sword',
  quarterstaff: 'Warstaff',
  warstaff: 'Warstaff',
  bodyarmour: 'Body Armour',
  helmet: 'Helmet',
  gloves: 'Gloves',
  boots: 'Boots',
  quiver: 'Quiver',
  amulet: 'Amulet',
  ring: 'Ring',
  belt: 'Belt',
  wand: 'Wand',
  staff: 'Staff',
  bow: 'Bow',
  crossbow: 'Crossbow',
  sceptre: 'Sceptre',
  jewel: 'Jewel',
  spear: 'Spear',
  talisman: 'Talisman',
  dagger: 'Dagger',
});

const PACKED_UNIQUES = [
  "Ab Aeterno\t\tBoots\tAbAeterno\t2\t2|Abyssus\t\tHelmet\tAbyssus\t2\t2|Adonia's Ego\t\tWand\tCourtlyDiscord\t1\t3",
  "Aegis Aurora\t\tShield\tAegisAurora\t2\t4|Against the Darkness\t\tJewel\tSanctumJewel\t1\t1|Agnar\t\tSword\tAgnar\t2\t3",
  "Ako's Answer\t\tWarstaff\tAkosAnswer\t2\t4|Alkem Eira\t\tShield\tAlkemEira\t2\t4|Alpha's Howl\t\tHelmet\tAlphasHowl\t2\t2",
  "Amor Mandragora\t\tTalisman\tAmorMandragora\t2\t2|Ancestral Arbalest\t\tCrossbow\tIronCommander\t2\t4",
  "Andvarius\t\tRing\tAndvarius\t1\t1|Apep's Supremacy\t\tFocii\tApepsSupremacy\t2\t3",
  "Apron of Emiran\t\tBody Armour\tApronOfEmiran\t2\t3|Arakaali's Gift\t\tCharm\tAntidoteUniqueCharm\t1\t1",
  "Arvil's Wheel\t\tShield\tArvilsWheel\t2\t4|Ashcaller\t\tWand\tAshcaller\t1\t3|Ashrend\t\tBody Armour\tAshrend\t2\t3",
  "Asphyxia's Wrath\t\tQuiver\tAsphyxiasWrath\t2\t3|Assailum\t\tHelmet\tAssailum\t2\t2",
  "Astramentis\t\tAmulet\tAstramentis\t1\t1|Atsak's Sight\t\tHelmet\tBalefulTemperance\t2\t2",
  "Atziri's Acuity\t\tGloves\tAtzirisAcuity\t2\t2|Atziri's Contempt\t\tSpear\tAtziriStaffBlood\t1\t4",
  "Atziri's Disdain\t\tHelmet\tAtzirisDisdain\t2\t2|Atziri's Rule\t\tStaff\tAtziriStaff\t2\t4",
  "Atziri's Splendour\t\tBody Armour\tAtzirisSplendour\t2\t3|Atziri's Step\t\tBoots\tAtzirisStep\t2\t2",
  "Aurseize\t\tGloves\tAurseize\t2\t2|Beacon of Azis\t\tAmulet\tBeaconOfAzis\t1\t1|Beetlebite\t\tBoots\tChainsOfDeshret\t2\t2",
  "Beira's Anguish\t\tCharm\tDousingUniqueCharm\t1\t1|Belly of the Beast\t\tBody Armour\tBellyOfTheBeast\t2\t3",
  "Belmund's Bandolier\t\tBelt\tBelmundsBandolier\t2\t1|Belmund's Bane\t\tDagger\tBelmundsBane\t1\t3",
  "Benevolence\t\tSword\tChayulasSword\t2\t3|Berek's Grip\t\tRing\tBereksGrip\t1\t1|Berek's Pass\t\tRing\tBereksPass\t1\t1",
  "Berek's Respite\t\tRing\tBereksRespite\t1\t1|Beyond Reach\t\tQuiver\tBreachQuiver\t2\t3|Bijouborne\t\tBelt\tTwinclasp\t2\t1",
  "Birth of Fury\t\tBoots\tBirthOfFury\t2\t2|Birthright Buckle\t\tBelt\tBirthrightBuckle\t2\t1",
  "Bitterbloom\t\tBody Armour\tDarkwoodPerianth\t2\t3|Black Sun Crest\t\tHelmet\tBlackSunCrest\t2\t2",
  "Blackbraid\t\tBody Armour\tBlackbraid\t2\t3|Blackflame\t\tRing\tBlackflame\t1\t1|Blackgleam\t\tQuiver\tBlackgleam\t2\t3",
  "Blackheart\t\tRing\tBlackheart\t1\t1|Blessed Bonds\t\tGloves\tBlessedBonds\t2\t2",
  "Blistering Bond\t\tRing\tBlisteringBond\t1\t1|Blood of the Warrior\t\tFlask\tBloodOfTheKarui\t1\t2",
  "Blood Price\t\tHelmet\tBloodPrice\t2\t2|Bloodbarrier\t\tShield\tBloodBarrier\t2\t4",
  "Blueflame Bracers\t\tGloves\tSunConstrictor\t2\t2|Bluetongue\t\tSword\tBluetongue\t2\t3|Bonemeld\t\tAmulet\tBonemeld\t1\t1",
  "Bones of Ullr\t\tBoots\tBonesOfUllr\t2\t2|Brain Rattler\t\tMace\tBrainrattler\t2\t4",
  "Bramblejack\t\tBody Armour\tBramblejack\t2\t3|Breath of the Mountains\t\tCharm\tSapphireUniqueCharm\t1\t1",
  "Briarpatch\t\tBoots\tBriarpatch\t2\t2|Briskwrap\t\tBody Armour\tBriskwrap\t2\t3",
  "Bristleboar\t\tBody Armour\tBristleboar\t2\t3|Bronzebeard\t\tHelmet\tBronzebeard\t2\t2",
  "Brutus' Lead Sprinkler\t\tMace\tBrutusLeadSprinkler\t2\t4|Brynhand's Mark\t\tMace\tBrynhandsMark\t2\t4",
  "Bursting Decay\t\tRing\tBurstingDecay\t1\t1|Bushwhack\t\tBoots\tBushwack\t2\t2|Byrnabas\tBrynabas\tBelt\tByrnabas\t2\t1",
  "Cadiro's Gambit\t\tQuiver\tPerandusTurnstile\t2\t3|Calgyra's Arc\t\tShield\tCalgyrasArc\t2\t4",
  "Call of the Brotherhood\t\tRing\tCallOfTheBrotherhood\t1\t1|Candlemaker\t\tGloves\tCandlemaker\t2\t2",
  "Carnage Heart\t\tAmulet\tCarnageHeart\t1\t1|Carrion Call\t\tFocii\tCarrionCall\t2\t3",
  "Cat O' Nine Tails\t\tBelt\tCatONineTails\t2\t1|Chainsting\t\tSpear\tChainsting\t1\t4",
  "Chernobog's Pillar\t\tShield\tChernobogsPillar\t2\t4|Chober Chaber\t\tMace\tChoberChaber\t2\t4",
  "Choir of the Storm\t\tAmulet\tChoirOfTheStorm\t1\t1|Cloak of Defiance\t\tBody Armour\tCloakOfDefiance\t2\t3",
  "Cloak of Flame\t\tBody Armour\tCloakOfFlame\t2\t3|Coat of Red\t\tBody Armour\tCoatOfRed\t2\t3",
  "Collapsing Horizon\t\tWarstaff\tCollapsingHorizon\t2\t4|Constricting Command\t\tHelmet\tConstrictingCommand\t2\t2",
  "Controlled Metamorphosis\t\tJewel\tBreachJewel\t1\t1|Cornathaum\t\tHelmet\tCornathaum\t2\t2",
  "Corona of the Red Sun\t\tHelmet\tCoronaOfTheRedSun\t2\t2|Corpsewade\t\tBoots\tCorpsewade\t2\t2",
  "Cospri's Will\t\tBody Armour\tCosprisWill\t2\t3|Couture of Crimson\t\tBody Armour\tCoutureOfCrimson\t2\t3",
  "Coward's Legacy\t\tBelt\tCowardsLegacy\t2\t1|Cracklecreep\t\tRing\tCracklecreep\t1\t1",
  "Cradle of Blood\t\tFlask\tCradleOfBlood\t1\t2|Crest of Ardura\t\tShield\tCrestOfArdura\t2\t4",
  "Crown of Eyes\t\tHelmet\tCrownOfEyes\t2\t2|Crown of the Pale King\t\tHelmet\tCrownOfThePaleKing\t2\t2",
  "Crown of the Victor\t\tHelmet\tCrownOfTheVictor\t2\t2|Crown of Thorns\t\tHelmet\tCrownOfThorns\t2\t2",
  "Cursecarver\t\tWand\tClawmark\t1\t3|Daevata's Wind\t\tSpear\tDaevatasWind\t1\t4",
  "Daresso's Defiance\t\tBody Armour\tDaressosDefiance\t2\t3|Darkness Enthroned\t\tBelt\tDarknessEnthroned\t2\t1",
  "Darkray Vectors\t\tBoots\tDarkrayVectors\t2\t2|Death Articulated\t\tGloves\tDeathArticulated\t2\t2",
  "Death Rush\t\tRing\tDeathRush\t1\t1|Death's Hand\t\tSceptre\tDeathsHand\t2\t3|Death's Harp\t\tBow\tDeathsHarp\t2\t4",
  "Deathblow\t\tGloves\tDeathblow\t2\t2|Deathrattle\t\tFocii\tDeathRattle\t2\t3",
  "Decree of Acuity\t\tHelmet\tSightlessConviction\t2\t2|Decree of Flight\t\tBoots\tBoundlessAuthority\t2\t2",
  "Decree of Loyalty\t\tBody Armour\tUnfalteringFaith\t2\t3|Defiance of Destiny\t\tAmulet\tDefianceOfDestiny\t1\t1",
  "Deidbell\t\tHelmet\tDeidbell\t2\t2|Demon Stitcher\t\tGloves\tDemonStitcher\t2\t2|Dionadair\t\tShield\tDionadair\t2\t4",
  "Doedre's Damning\t\tRing\tDoedresDamning\t1\t1|Doedre's Tenure\t\tGloves\tEnraptHands\t2\t2",
  "Doomfletch\t\tBow\tDoomfletch\t2\t4|Doomgate\t\tShield\tDoomgate\t2\t4",
  "Doryani's Prototype\t\tBody Armour\tDoryanisPrototype\t2\t3|Double Vision\t\tCrossbow\tDoubleVision\t2\t4",
  "Dreadfist\t\tGloves\tDreadfist\t2\t2|Dreadroar\t\tAmulet\tDreadroar\t1\t1|Dream Fragments\t\tRing\tDreamFragments\t1\t1",
  "Dreamer's Benediction\t\tGloves\tHandOfTheLords\t2\t2|Drillneck\t\tQuiver\tDrillneck\t2\t3",
  "Duality\t\tWarstaff\tStjorvar\t2\t4|Dunkelhalt\t\tShield\tDunkelhalt\t2\t4|Dusk Vigil\t\tStaff\tDuskVigil\t2\t4",
  "Duskblight\t\tBoots\tDuskblight\t2\t2|Dustbloom\t\tBody Armour\tDustbloom\t2\t3|Earthbound\t\tStaff\tEarthbound\t2\t4",
  "Echo of Kalandra\t\tSword\tIterExsilium\t2\t3|Edge of Confluence\t\tSword\tEdgeOfConfluence\t2\t3",
  "Edyrn's Tusks\t\tBody Armour\tEdyrnsTusks\t2\t3|Effigy of Cruelty\t\tFocii\tEffigyOfCruelty\t2\t3",
  "Elevore\t\tHelmet\tElevore\t2\t2|Elysium\t\tSword\tWarpedHorizon\t2\t3|Empire's Grasp\t\tGloves\tEmpiresGrasp\t2\t2",
  "Enezun's Charge\t\tWand\tEnezunsCharge\t1\t3|Enfolding Dawn\t\tBody Armour\tEnfoldingDawn\t2\t3",
  "Erian's Cobble\t\tHelmet\tGrimrotCoif\t2\t2|Ervig's Cane\t\tStaff\tErvigsRuin\t2\t4",
  "Eshtera's Path\tSekhema's Resolve Cold\tRing\tRimeveilSeal\t1\t1|Essentia Sanguis\t\tGloves\tEssentiaSanguis\t2\t2",
  "Eventide Petals\t\tAmulet\tNattblom\t1\t1|Evergrasping Ring\t\tRing\tEvergraspingRing\t1\t1",
  "Eye of Chayula\t\tAmulet\tEyeOfChayula\t1\t1|Eyes of the Runefather\t\tShield\tVindromyr\t2\t4",
  "Ezomyte Peak\t\tHelmet\tEzomytePeak\t2\t2|Facebreaker\t\tGloves\tFacebreaker\t2\t2",
  "Fairgraves' Curse\t\tBow\tDealersHand\t2\t4|Feathered Fortress\t\tShield\tFeatheredFortress\t2\t4",
  "Fellflight\t\tAmulet\tFellflight\t1\t1|Fidelio\t\tHelmet\tFidelio\t2\t2|Fireflower\t\tAmulet\tFireflower\t1\t1",
  "Fixation of Yix\t\tAmulet\tFixationOfYix\t1\t1|Flesh Crucible\t\tJewel\tVivisection\t1\t1",
  "Font of Power\t\tSceptre\tFontOfPower\t2\t3|For Utopia\t\tCharm\tStoneUniqueCharm\t1\t1",
  "Forbidden Gaze\t\tHelmet\tForbiddenGaze\t2\t2|Forgotten Warden\t\tBody Armour\tTheAncientOrder\t2\t3",
  "Forsaken Bangle\t\tCharm\tChaosUniqueCharm\t1\t1|Foxshade\t\tBody Armour\tFoxform\t2\t3",
  "From Nothing\t\tJewel\tRitualJewel\t1\t1|Frostbreath\t\tMace\tFrostbreath\t2\t4",
  "Fury of the King\t\tTalisman\tVesselOfWrath\t2\t2|Gamblesprint\t\tBoots\tGamblesprint\t2\t2",
  "Gatecrasher\t\tCrossbow\tImpactCrossbow\t2\t4|Geofri's Sanctuary\t\tBody Armour\tGeofrisSanctuary\t2\t3",
  "Ghostmarch\t\tBoots\tGhostmarch\t2\t2|Ghostwrithe\t\tBody Armour\tGhostwrithe\t2\t3",
  "Gifts from Above\t\tRing\tGiftsFromAbove\t1\t1|Glimpse of Chaos\t\tHelmet\tGlimpseOfChaos\t2\t2",
  "Gloamgown\t\tBody Armour\tGloamgown\t2\t3|Gloomform\t\tBody Armour\tGatheringGloom\t2\t3|Glowswarm\t\tRing\tGlowswarm\t1\t1",
  "Goldrim\t\tHelmet\tGoldrim\t2\t2|Goregirdle\t\tBelt\tGoregirdle\t2\t1|Grand Spectrum\t\tJewel\tGrandSpectrum_Ruby\t1\t1",
  "Grand Spectrum\t\tJewel\tGrandSpectrum_Emerald\t1\t1|Grand Spectrum\t\tJewel\tGrandSpectrum_Sapphire\t1\t1",
  "Grasp of Undeath\t\tWand\tRodOfEnervation\t1\t3|Gravebind\t\tGloves\tGravebind\t2\t2",
  "Graveturn Bell\t\tWand\tDeadRinger\t1\t3|Greed's Embrace\t\tBody Armour\tGreedsEmbrace\t2\t3",
  "Greentusk\t\tSword\tGreentusk\t2\t3|Greymake\t\tHelmet\tGreymake\t2\t2|Grip of Kulemak\t\tRing\tTokenOfPassage01\t1\t1",
  "Grip of Kulemak\t\tRing\tTokenOfPassage02\t1\t1|Grip of Kulemak\t\tRing\tTokenOfPassage03\t1\t1",
  "Grip of Kulemak\t\tRing\tTokenOfPassage04\t1\t1|Grip of Kulemak\t\tRing\tTokenOfPassage05\t1\t1",
  "Grip of Winter\t\tGloves\tGripOfWinter\t2\t2|Guiding Palm\t\tSceptre\tGuidingPalmFire\t2\t3",
  "Guiding Palm\t\tSceptre\tGuidingPalmCold\t2\t3|Guiding Palm\t\tSceptre\tGuidingPalmLightning\t2\t3",
  "Guiding Palm of the Eye\t\tSceptre\tGuidingPalmCold\t2\t3|Guiding Palm of the Heart\t\tSceptre\tGuidingPalmFire\t2\t3",
  "Guiding Palm of the Mind\t\tSceptre\tGuidingPalmLightning\t2\t3|Hand of Weeping Black\t\tSceptre\tArmOfSaresh\t2\t3",
  "Hand of Wisdom and Action\t\tGloves\tHandOfWisdomAndAction\t2\t2|Hateforge\t\tGloves\tHateforge\t2\t2",
  "Headhunter\t\tBelt\tHeadhunter\t2\t1|Heart of the Well\t\tJewel\tApostatesHeart\t1\t1",
  "Heartbound Loop\t\tRing\tHeartboundLoop\t1\t1|Heatshiver\t\tHelmet\tHeatshiver\t2\t2",
  "Heroic Tragedy\t\tJewel\tExpeditionJewel\t1\t1|Hiltless\t\tSword\tHiltless\t2\t3",
  "Hinekora's Sight\t\tAmulet\tHinekorasSight\t1\t1|Hinekora's Will\t\tAmulet\tHinekorasFarsight\t1\t1",
  "Hoghunt\t\tMace\tHoghunt\t2\t4|Horns of Brynden\tHorns of Bynden\tHelmet\tHornsOfBrynden\t2\t2",
  "Horror's Flight\t\tGloves\tChokingMists\t2\t2|Hrimnor's Hymn\t\tMace\tHrimnorsHymn\t2\t4",
  "Hyrri's Ire\t\tBody Armour\tHyrrisIre\t2\t3|Hysseg's Claw\t\tTalisman\tHandOfTheClan\t2\t2",
  "Icefang Orbit\t\tRing\tIcefangOrbit\t1\t1|Icetomb\t\tBody Armour\tIcetomb\t2\t3|Idle Hands\t\tGloves\tIdleHands\t2\t2",
  "Idol of Uldurn\t\tAmulet\tIdolOfUldurn\t1\t1|Igniferis\t\tAmulet\tIgniferis\t1\t1",
  "Immaculate Adherence\t\tAmulet\tChainsOfAdherence\t1\t1|Indigon\t\tHelmet\tIndigon\t2\t2",
  "Ingenuity\t\tBelt\tWidowmaker\t2\t1|Innsmouth\t\tHelmet\tInnsmouth\t2\t2|Ironbound\t\tBow\tIronbound\t2\t4",
  "Irongrasp\t\tBody Armour\tIrongrasp\t2\t3|Ironride\t\tHelmet\tIronride\t2\t2|Jarngreipr\t\tGloves\tJarngreipr\t2\t2",
  "Kalandra's Touch\t\tRing\tMirrorRing\t1\t1|Kaltenhalt\t\tShield\tKaltenhalt\t2\t4",
  "Kaom's Heart\t\tBody Armour\tKaomsHeart\t2\t3|Kaom's Roots\t\tBoots\tKaomsRoots\t2\t2|Keelhaul\t\tBelt\tKeelhaul\t2\t1",
  "Keeper of the Arc\t\tHelmet\tKeeperOfTheArc\t2\t2|Killjoy\t\tGloves\tKilljoy\t2\t2",
  "Kitoko's Current\t\tGloves\tGaruksCurrent\t2\t2|Lavianga's Spirits\t\tFlask\tLaviangasSpirit\t1\t2",
  "Leer Cast\t\tHelmet\tLeercast\t2\t2|Legionstride\t\tBoots\tLegionstride\t2\t2",
  "Leopold's Applause\t\tGloves\tLeopoldsApplause\t2\t2|Levinstone\t\tRing\tStoneOfOndar\t1\t1",
  "Lifesprig\t\tWand\tLifesprig\t1\t3|Lightning Coil\t\tBody Armour\tLightningCoil\t2\t3",
  "Ligurium Talisman\t\tAmulet\tLiguriumTalisman\t1\t1|Liminal Coil\t\tWand\tCoilOfUndoing\t1\t3",
  "Lioneye's Glare\t\tBow\tLioneyesGlare\t2\t4|Lochtonial Caress\t\tGloves\tLochtonialCaress\t2\t2",
  "Loreweave\t\tBody Armour\tLoreweave\t2\t3|Luminous Pace\t\tBoots\tBatedPace\t2\t2|Lycosidae\t\tShield\tLycosa\t2\t4",
  "Mageblood\t\tBelt\tMageblood\t2\t1|Mahuxotl's Machination\t\tShield\tMahuxotlsMachination\t2\t4",
  "Makoto\t\tSword\tMakoto\t2\t3|Maligaro's Virtuosity\t\tGloves\tMaligarosVirtuosity\t2\t2",
  "Marohi Erqi\t\tMace\tMarohiErqi\t2\t4|Mask of the Sanguimancer\t\tHelmet\tPhantomBlood\t2\t2",
  "Mask of the Stitched Demon\t\tHelmet\tMaskOfTheStitchedDemon\t2\t2|Matsya\t\tWarstaff\tMatsya\t2\t4",
  "Megalomaniac\t\tJewel\tDeliriumJewel\t1\t1|Meginord's Girdle\t\tBelt\tMeginordsGirdle\t2\t1",
  "Melting Maelstrom\t\tFlask\tMeltingMaelstrom\t1\t2|Merit of Service\t\tShield\tMeritOfService\t2\t4",
  "Midnight Braid\t\tBelt\tMidnightBraid\t2\t1|Mind of the Council\t\tHelmet\tMindOfTheCouncil\t2\t2",
  "Ming's Heart\t\tRing\tMingsHeart\t1\t1|Mist Whisper\t\tCrossbow\tMistWhisper\t2\t4|Mjölner\t\tMace\tMjolner\t2\t4",
  "Molten Tenet\tInfernoclasp\tBelt\tInfernoclasp\t2\t1|Morior Invictus\t\tBody Armour\tMoriorInvictus_M\t2\t3",
  "Murkshaft\t\tQuiver\tMurkshaft\t2\t3|Myris Uxor\t\tHelmet\tMyrisUxor\t2\t2|Nascent Hope\t\tCharm\tThawingUniqueCharm\t1\t1",
  "Nazir's Judgement\t\tWarstaff\tNazirsJudgement\t2\t4|Nebuloch\t\tMace\tNebuloch\t2\t4",
  "Necromantle\t\tBody Armour\tNecromantle\t2\t3|Ngamahu's Chosen\t\tCharm\tRubyUniqueCharm\t1\t1",
  "Nightfall\t\tShield\tTulShield\t2\t4|Nighthowl\t\tAmulet\tNighthowl\t1\t1|Nightscale\t\tGloves\tNightscale\t2\t2",
  "Nightwalker\t\tBoots\tShadowstep\t2\t2|Nocturne\t\tShield\tNocturne\t2\t4|Northpaw\t\tGloves\tNorthpaw\t2\t2",
  "Oaksworn\t\tShield\tOaksworn\t2\t4|Obern's Bastion\t\tBoots\tObernsBastion\t2\t2",
  "Olroth's Resolve\t\tFlask\tOlrothsResolve\t1\t2|Olrovasara\t\tMace\tOlrovasara\t2\t4",
  "Opportunity\t\tFlask\tTranscendantThirst\t1\t2|Original Sin\t\tRing\tOriginalSin\t1\t1",
  "Oro's Sacrifice\t\tSword\tOrosSacrifice\t2\t3|Painter's Servant\t\tGloves\tPaintersServant\t2\t2",
  "Pale Sovereign's Demand\t\tJewel\tConquerorsDemand\t1\t1|Palm of the Dreamer\t\tSceptre\tOpenPalmOfTheDreamer\t2\t3",
  "Pariah's Embrace\t\tBody Armour\tPariahsEmbrace\t2\t3|Penance\t\tCrossbow\tVampiricCrossbow\t2\t4",
  "Perandus Seal\t\tRing\tPerandusSeal\t1\t1|Perfidy\t\tBody Armour\tPerfidy\t2\t3|Periphery\t\tBow\tFluttermoth\t2\t4",
  "Pillar of the Caged God\t\tWarstaff\tPillarOfTheCagedGod\t2\t4|Plaguefinger\t\tGloves\tPlaguefinger\t2\t2",
  "Pledge of Absolution\tAerisvane's Wings\tGloves\tAerisvanesWings\t2\t2|Polcirkeln\t\tRing\tPolcirkeln\t1\t1",
  "Powertread\t\tBoots\tPowertread\t2\t2|Pragmatism\t\tBody Armour\tPragmatism\t2\t3",
  "Prayers for Rain\t\tBody Armour\tPrayersForRain\t2\t3|Prism Guardian\t\tShield\tPrismGuardian\t2\t4",
  "Prism of Belief\t\tJewel\tPrismOfBelief\t1\t1|Prized Pain\t\tRing\tPrizedPain\t1\t1",
  "Quatl's Molt\t\tBody Armour\tQuatlsMolt\t2\t3|Quecholli\t\tMace\tQuecholli\t2\t4",
  "Queen of the Forest\t\tBody Armour\tQueenOfTheForest\t2\t3|Quill Rain\t\tBow\tQuillRain\t2\t4",
  "Radiant Grief\t\tHelmet\tRadiantGrief\t2\t2|Rampart Raptor\t\tCrossbow\tRampartRaptor\t2\t4",
  "Rathpith Globe\t\tFocii\tRathpithGlobe\t2\t3|Rearguard\t\tQuiver\tRearguard\t2\t3|Redbeak\t\tSword\tRedbeak\t2\t3",
  "Redblade Banner\t\tShield\tRedbladeBanner\t2\t4|Redemption\t\tCrossbow\tTheRedemption\t2\t4",
  "Redflare Conduit\t\tBody Armour\tRedflareConduit\t2\t3|Reins of the Lord\t\tAmulet\tReinsOfTheLord\t1\t1",
  "Requiem\t\tSword\tWarpedHorizon\t2\t3|Revered Resin\t\tAmulet\tReveredResin\t1\t1",
  "Reverie\tHusk of Dreams\tBody Armour\tHuskOfDreams\t2\t3|Riptide\t\tSpear\tDepthcharge\t1\t4",
  "Rise of the Phoenix\t\tShield\tRisenPhoenix\t2\t4|Rite of Passage\t\tCharm\tGoldenUniqueCharm\t1\t1",
  "Rondel de Ezo\t\tShield\tRondelDeEzo\t2\t4|Rondel of Fragility\t\tAmulet\tRondelOfFragility\t1\t1",
  "Runeseeker's Call\t\tWand\tRunicDiviner\t1\t3|Ryslatha's Coil\t\tBelt\tRyslathasCoil\t2\t1",
  "Sable Edge\t\tSword\tReachOfNight\t2\t3|Sacred Flame\t\tSceptre\tSacredFlame\t2\t3",
  "Sacrosanctum\t\tBody Armour\tSacrosanctum\t2\t3|Sadist's Mercy\t\tMace\tMurkmaw\t2\t4",
  "Saffell's Frame\t\tShield\tSaffelsFrame\t2\t4|Safrin's Resolve\tSekhema's Resolve Fire\tRing\tEmberheartSeal\t1\t1",
  "Saitha's Spear\t\tSpear\tSaithasSpear\t1\t4|Sands of Silk\t\tBody Armour\tSandsOfSilk\t2\t3",
  "Sandstorm Visage\t\tHelmet\tSandstormVisage\t2\t2|Sanguine Diviner\t\tWand\tSanguineDiviner\t1\t3",
  "Sanguis Heroum\t\tCharm\tStaunchingUniqueCharm\t1\t1|Scold's Bridle\t\tHelmet\tScoldsBridle\t2\t2",
  "Screamcatcher\t\tStaff\tScreamcatcher\t2\t4|Sculpted Suffering\t\tMace\tSculptedSuffering\t2\t4",
  "Seed of Cataclysm\t\tRing\tSeedOfCataclysm\t1\t1|Seeing Stars\t\tMace\tSeeingStars\t2\t4",
  "Serle's Grit\t\tMace\tSerlesMasterwork\t2\t4|Serpent's Egg\t\tAmulet\tTheSerpentsEgg\t1\t1",
  "Serpent's Lesson\t\tFocii\tTonesOfFate\t2\t3|Seske's Spoon\t\tDagger\tHeadscrambler\t1\t3",
  "Seven-League Step\t\tBoots\tSevenLeagueStep\t2\t2|Shackles of the Wretched\t\tGloves\tShacklesOfTheWretched\t2\t2",
  "Shankgonne\t\tBoots\tShankgonne\t2\t2|Shattered Moon\t\tWand\tShatteredMoon\t1\t3",
  "Shavronne's Satchel\t\tBelt\tShavronnesSatchel\t2\t1|Shiversting\t\tSword\tShiversting\t2\t3|Shyaba\t\tMace\tShyaba\t2\t4",
  "Siegebreaker\t\tBelt\tSiegebreaker\t2\t1|Sierran Inheritance\t\tBody Armour\tMutewindSail\t2\t3",
  "Silks of Veneration\t\tBody Armour\tSilksOfVeneration\t2\t3|Silver Wolves Heirloom\t\tSword\tDomhansDespair\t2\t3",
  "Silverthorne\t\tShield\tSilverthorne\t2\t4|Sine Aequo\t\tGloves\tSineAequo\t2\t2",
  "Sire of Shards\t\tStaff\tSireOfShards\t2\t4|Skin of the Loyal\t\tBody Armour\tSkinOfTheLoyal\t2\t3",
  "Skysliver\t\tSpear\tSkysliver\t1\t4|Slivertongue\t\tBow\tSlivertongue\t2\t4|Snakebite\t\tGloves\tSnakebite\t2\t2",
  "Snakepit\t\tRing\tSnakepit\t1\t1|Solerai's Radiance\t\tBelt\tSoleraisRadiance\t2\t1|Solus Ipse\t\tHelmet\tSolusIpse\t2\t2",
  "Sorrowshroud\t\tBody Armour\tSorrowshroud\t2\t3|Soul Mantle\t\tBody Armour\tSoulMantle\t2\t3",
  "Soul Tether\t\tBelt\tSoulTether\t2\t1|Spinehail\t\tQuiver\tSpinehail\t2\t3|Spire of Ire\t\tSpear\tSpireOfIre\t1\t4",
  "Spiteful Floret\t\tTalisman\tCrimsonChrysalis\t2\t2",
  "Splinter of Lorrata\tSplinter of Loratta\tSpear\tSplinterOfLorrata\t1\t4|Splinterheart\t\tBow\tSplinterheart\t2\t4",
  "Split Personality\t\tJewel\tSplitPersonality\t1\t1|Stalwart Ode\t\tShield\tMageguard\t2\t4",
  "Starkonja's Head\t\tHelmet\tStarkonjasHead\t2\t2|Stone of Lazhwar\t\tAmulet\tStoneOfLazhwar\t1\t1",
  "Strugglescream\t\tAmulet\tDeliriumAmulet\t1\t1|Sunsplinter\t\tShield\tSunsplinter\t2\t4",
  "Surefooted Sigil\t\tAmulet\tSurefootedSigil\t1\t1|Surge of the Tide\t\tTalisman\tTawhoasDominion\t2\t2",
  "Svalinn\t\tShield\tSvalinn\t2\t4|Sylvan's Effigy\t\tSceptre\tPackleader\t2\t3|Tabula Rasa\t\tBody Armour\tTabulaRasa\t2\t3",
  "Tangletongue\t\tSpear\tTangletongue\t1\t4|Taryn's Shiver\t\tStaff\tTarynsShiver\t2\t4",
  "Temporalis\t\tBody Armour\tPilgrimsImage\t2\t3|Tetzlapokal's Desire\t\tBody Armour\tTetzlapokalsDesire\t2\t3",
  "The Adorned\t\tJewel\tTrialmasterJewel\t1\t1|The Anvil\t\tAmulet\tTheAnvil\t1\t1",
  "The Auspex\t\tBody Armour\tThe Auspex\t2\t3|The Barrow Dweller\t\tBody Armour\tTheBarrowDweller\t2\t3",
  "The Biting Gale\tKingsguard\tBody Armour\tKingsguard\t2\t3|The Black Cat\t\tCharm\tGroundingUniqueCharm\t1\t1",
  "The Black Doubt\t\tBody Armour\tTheBlackDoubt\t2\t3|The Black Insignia\t\tHelmet\tTheBlackCrest\t2\t2",
  "The Blood Thorn\t\tWarstaff\tTheBloodThorn\t2\t4|The Brass Dome\t\tBody Armour\tBrassDome\t2\t3",
  "The Bringer of Rain\t\tHelmet\tBringerOfRain\t2\t2|The Burden of Shadows\t\tStaff\tBurdenOfShadows\t2\t4",
  "The Burrower\t\tRing\tTheBurrower\t1\t1|The Celestial Brace\t\tGloves\tTheCelestialBrace\t2\t2",
  "The Coming Calamity\t\tBody Armour\tTheComingCalamity\t2\t3|The Covenant\t\tBody Armour\tTheCovenant\t2\t3",
  "The Dark Defiler\t\tSceptre\tDarkDefiler\t2\t3|The Deepest Tower\t\tHelmet\tTheDeepestTower\t2\t2",
  "The Devouring Diadem\t\tHelmet\tDevouringDiadem\t2\t2|The Empty Roar\t\tMace\tTheEmptyRoar\t2\t4",
  "The Eternal Spark\t\tFocii\tEternalSpark\t2\t3|The Everlasting Gaze\t\tAmulet\tTheEverlastingGaze\t1\t1",
  "The Fall of the Axe\t\tCharm\tSilverUniqueCharm\t1\t1|The Fallen Formation\t\tBody Armour\tFallenFormation\t2\t3",
  "The Flame of Hope\t\tBow\tTheFlameOfHope\t2\t4|The Flesh Poppet\t\tTalisman\tTheSkinThief\t2\t2",
  "The Gnashing Sash\t\tBelt\tGnashingSash\t2\t1|The Hallowed Monarch\t\tHelmet\tTheHallowedMonarch\t2\t2",
  "The Hammer of Faith\t\tMace\tHammerOfTheChurch\t2\t4|The Hollow Mask\t\tHelmet\tMaskOfTheHollow\t2\t2",
  "The Honoured Dead\t\tHelmet\tDevotionHelm\t2\t2|The Infinite Pursuit\t\tBoots\tTheInfinitePursuit\t2\t2",
  "The Knight-errant\t\tBoots\tKnightErrant\t2\t2|The Last Lament\t\tCrossbow\tTheGrandDesign\t2\t4",
  "The Lethal Draw\t\tQuiver\tTheLethalDraw\t2\t3|The Leviathan\t\tBody Armour\tTheLeviathan\t2\t3",
  "The Mutable Star\t\tBody Armour\tMutableStar\t2\t3|The Ordained\t\tSpear\tTheOrdained\t1\t4",
  "The Pandemonius\t\tAmulet\tThePandemonius\t1\t1|The Prisoner's Manacles\t\tGloves\tPrisonersManacles\t2\t2",
  "The Rat Cage\t\tBody Armour\tTheRatCage\t2\t3|The Raven's Flock\t\tStaff\tRoostOfTheRavenKing\t2\t4",
  "The Road Warrior\tThe Immortan\tBody Armour\tTheRoadWarrior\t2\t3|The Sands of Time\t\tSceptre\tTheSandsOfTime\t2\t3",
  "The Searing Touch\t\tStaff\tSearingTouch\t2\t4|The Sentry\t\tWarstaff\tTheSentry\t2\t4",
  "The Smiling Knight\t\tHelmet\tTheSmilingKnight\t2\t2|The Sunken Vessel\t\tBody Armour\tTheSunkenVessel\t2\t3",
  "The Surrender\t\tShield\tTheSurrender\t2\t4|The Taming\t\tRing\tTheTaming\t1\t1",
  "The Thaumic Draw\t\tQuiver\tTheThaumicDraw\t2\t3|The Three Dragons\t\tHelmet\tTheThreeDragons\t2\t2",
  "The Unborn Lich\t\tStaff\tKulemaksBirth\t2\t4|The Unleashed\t\tBody Armour\tEndurfaedyr\t2\t3",
  "The Vertex\t\tHelmet\tTheVertex\t2\t2|The Vile Knight\t\tHelmet\tTheVileKnight\t2\t2",
  "The Wailing Wall\t\tShield\tTheWailingWall\t2\t4|The Wanderer\t\tBody Armour\tTheWanderer\t2\t3",
  "The Watcher in the Dark\t\tStaff\tScullStaff\t2\t4|The Whispering Ice\t\tStaff\tWhisperingIce\t2\t4",
  "The Wicked Quill\t\tWand\tTheWickedQuill\t1\t3|Thief's Torment\t\tRing\tThiefsTorment\t1\t1",
  "Threaded Light\t\tFocii\tThreadedLight\t2\t3|Thrillsteel\t\tHelmet\tThrillsteel\t2\t2",
  "Thunderfist\t\tGloves\tThunderfist\t2\t2|Thunderstep\t\tBoots\tThunderousSilence\t2\t2",
  "Tidebreaker\t\tMace\tTidebreaker\t2\t4|Titanrot Cataphract\t\tBody Armour\tTitanrotCataphract\t2\t3",
  "Torchoak Step\t\tBoots\tTorchoakStep\t2\t2|Trampletoe\t\tBoots\tTrampletoe\t2\t2|Treefingers\t\tGloves\tTreefingers\t2\t2",
  "Trenchtimbre\t\tMace\tTrenchtimbre\t2\t4|Trephina\t\tMace\tTrephina\t2\t4",
  "Twisted Empyrean\t\tMace\tSpiderVerisiumMaul\t2\t4|Tyranny's Grip\t\tSpear\tArmsLength\t1\t4",
  "Uhtred's Chalice\t\tFlask\tUhtredsLegacy\t1\t2|Umbilicus Immortalis\t\tBelt\tUmbilicusImmortalis\t2\t1",
  "Undying Hate\t\tJewel\tUndyingHatred\t1\t1|Ungil's Harmony\t\tAmulet\tUngilsHarmony\t1\t1",
  "Valako's Roar\t\tCharm\tTopazUniqueCharm\t1\t1|Valako's Vice\t\tGloves\tValakosVice\t2\t2",
  "Veil of the Night\t\tHelmet\tVeilOfTheNight\t2\t2|Veilpiercer\t\tRing\tVeilpiercer\t1\t1",
  "Venopuncture\t\tRing\tVenopuncture\t1\t1|Ventor's Gamble\t\tRing\tVentorsGamble\t1\t1",
  "Vestige of Darkness\t\tHelmet\tCrownOfTheWendigo\t2\t2|Vigilant View\t\tRing\tVigilantView\t1\t1",
  "Vile Communion\t\tAmulet\tVileCommunion\t1\t1|Viper's Pledge\t\tDagger\tTheRiver\t1\t3",
  "Vis Mortis\t\tBody Armour\tVisMortis\t2\t3|Visage of Ayah\t\tHelmet\tVisageOfAyah\t2\t2|Voices\t\tJewel\tVoices\t1\t1",
  "Voll's Protector\t\tBody Armour\tVollsProtector\t2\t3|Voltaxic Rift\t\tBow\tVoltaxicRift\t2\t4",
  "Vow of Naoma\tThe Dancing Mirage\tBody Armour\tTheDancingMirage\t2\t3|Waistgate\t\tBelt\tWaistgate\t2\t1",
  "Wake of Destruction\t\tBoots\tWakeOfDestruction\t2\t2|Wandering Reliquary\t\tBody Armour\tWanderingReliquary\t2\t3",
  "Wanderlust\t\tBoots\tWanderlust\t2\t2|Waveshaper\t\tBody Armour\tWaveshaper\t2\t3",
  "Whisper of the Brotherhood\t\tRing\tWhisperOfTheBrotherhood\t1\t1|Widow's Reign\t\tBody Armour\tWidowsReign\t2\t3",
  "Widowhail\t\tBow\tWidowhail\t2\t4|Window to Paradise\t\tShield\tWindowToParadise\t2\t4|Windripper\t\tBow\tWindripper\t2\t4",
  "Windscream\t\tBoots\tWindscream\t2\t2|Wings of Caelyn\t\tHelmet\tWingsOfCaelyn\t2\t2",
  "Winter's Bite\t\tDagger\tNevermelt\t1\t3|Wondertrap\t\tBoots\tWondertrap\t2\t2|Wulfsbane\t\tShield\tWulfsbane\t2\t4",
  "Wylund's Stake\t\tMace\tTheStake\t2\t4|Xoph's Blood\t\tAmulet\tXophsBlood\t1\t1",
  "Yoke of Suffering\t\tAmulet\tYokeOfSuffering\t1\t1|Yriel's Fostering\t\tBody Armour\tYrielsFostering\t2\t3",
  "Zaida's Longevity\tSekhema's Resolve Lightning\tRing\tStormforgedSeal\t1\t1",
  "Zalatl's Ire\t\tTalisman\tVaalWolfTalisman\t2\t2|Zerphi's Genesis\t\tBelt\tZerphisGenesis\t2\t1",
  "Zerphi's Serape\t\tBody Armour\tZerphisSerape\t2\t3",
].join('|');

function normKey(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

const _hasOwnUniq = Object.prototype.hasOwnProperty;

export function extractArtKey(artKeyOrPath) {
  const raw = String(artKeyOrPath || '')
    .trim()
    .replace(/\\/g, '/');
  if (!raw) return '';
  const slash = raw.lastIndexOf('/');
  const base = slash >= 0 ? raw.slice(slash + 1) : raw;
  return base.replace(/\.(?:dds|png)$/i, '');
}

let _byArtNorm = null;
let _byClass = null;
let _byNameLow = null;

function ensureUniquesIndex() {
  if (_byArtNorm !== null) return;
  _byArtNorm = Object.create(null);
  _byClass = Object.create(null);
  _byNameLow = Object.create(null);

  const pushUnique = (bucket, k, val) => {
    if (!k) return;
    if (!bucket[k]) bucket[k] = [val];
    else if (bucket[k].indexOf(val) < 0) bucket[k].push(val);
  };

  const records = PACKED_UNIQUES.split('|');
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec) continue;
    const p = rec.split('\t');
    if (p.length < 6) continue;
    const name = p[0];
    const id = p[1] || name;
    const itemClass = p[2];
    const artKey = p[3];
    const width = parseInt(p[4], 10) || 1;
    const height = parseInt(p[5], 10) || 1;

    const meta = Object.freeze({ name, id, itemClass, artKey, width, height });
    const nameLow = name.toLowerCase();
    if (!_byNameLow[nameLow]) _byNameLow[nameLow] = meta;
    const idLow = id.toLowerCase();
    if (!_byNameLow[idLow]) _byNameLow[idLow] = meta;

    pushUnique(_byArtNorm, normKey(artKey), name);
    pushUnique(_byArtNorm, normKey(id), name);
    pushUnique(_byArtNorm, normKey(name), name);
    pushUnique(_byClass, itemClass, name);
  }

  for (const k of Object.keys(_byArtNorm)) Object.freeze(_byArtNorm[k]);
  for (const k of Object.keys(_byClass)) Object.freeze(_byClass[k]);
  Object.freeze(_byArtNorm);
  Object.freeze(_byClass);
  Object.freeze(_byNameLow);
}

export function resolveUniqueByArtKey(artKeyOrPath) {
  const stem = extractArtKey(artKeyOrPath);
  if (!stem) return [];
  ensureUniquesIndex();
  return _byArtNorm[normKey(stem)] || [];
}

export function getUniquesByBaseType(baseType) {
  const key = String(baseType || '')
    .trim()
    .toLowerCase();
  if (!key) return [];
  return _baseTypeLowMap[key] || [];
}

export function getUniquesByClass(itemClass) {
  const raw = String(itemClass || '').trim();
  if (!raw) return [];
  ensureUniquesIndex();
  if (_byClass[raw]) return _byClass[raw];
  const nk = normKey(raw);
  const canon = _hasOwnUniq.call(ITEM_CLASS_ALIASES, nk) ? ITEM_CLASS_ALIASES[nk] : '';
  return canon && _byClass[canon] ? _byClass[canon] : [];
}

export function lookupUniqueMeta(nameOrId) {
  const key = String(nameOrId || '')
    .trim()
    .toLowerCase();
  if (!key) return null;
  ensureUniquesIndex();
  return _byNameLow[key] || null;
}

export function resolveUniqueCandidates(itemOrBaseType, opts = {}) {
  if (!itemOrBaseType) {
    return { matchedBy: 'none', names: [], ambiguous: false, artKey: '', baseType: '' };
  }
  if (typeof itemOrBaseType === 'string') {
    const byBase = getUniquesByBaseType(itemOrBaseType);
    if (byBase.length > 0) {
      return {
        matchedBy: 'baseType',
        names: byBase,
        ambiguous: byBase.length > 1,
        artKey: '',
        baseType: itemOrBaseType,
      };
    }
    const byArt = resolveUniqueByArtKey(itemOrBaseType);
    if (byArt.length > 0) {
      return {
        matchedBy: 'art',
        names: byArt,
        ambiguous: byArt.length > 1,
        artKey: extractArtKey(itemOrBaseType),
        baseType: '',
      };
    }
    return { matchedBy: 'none', names: [], ambiguous: false, artKey: '', baseType: itemOrBaseType };
  }

  const artRaw = String(
    itemOrBaseType.artPath || itemOrBaseType.uniqueName || itemOrBaseType.worldItemUniqueName || ''
  ).trim();
  const baseType = String(itemOrBaseType.baseName || itemOrBaseType.baseType || itemOrBaseType.worldItemBaseName || '').trim();
  const artKey = extractArtKey(artRaw);

  if (artKey) {
    const byArt = resolveUniqueByArtKey(artKey);
    if (byArt.length > 0) {
      return {
        matchedBy: 'art',
        names: byArt,
        ambiguous: byArt.length > 1,
        artKey,
        baseType,
      };
    }
  }

  if (baseType) {
    const byBase = getUniquesByBaseType(baseType);
    if (byBase.length > 0) {
      return {
        matchedBy: 'baseType',
        names: byBase,
        ambiguous: byBase.length > 1,
        artKey,
        baseType,
      };
    }
  }

  if (opts && opts.allowClassFallback && itemOrBaseType.itemClass) {
    const byCls = getUniquesByClass(itemOrBaseType.itemClass);
    if (byCls.length > 0) {
      return {
        matchedBy: 'itemClass',
        names: byCls,
        ambiguous: byCls.length > 1,
        artKey,
        baseType,
      };
    }
  }

  return { matchedBy: 'none', names: [], ambiguous: false, artKey, baseType };
}

export default {
  UNIQUE_CATALOG_SIZE,
  UNIQUE_NAME_COUNT,
  UNIQUES_BY_BASE_TYPE,
  extractArtKey,
  resolveUniqueByArtKey,
  getUniquesByBaseType,
  getUniquesByClass,
  lookupUniqueMeta,
  resolveUniqueCandidates,
};
