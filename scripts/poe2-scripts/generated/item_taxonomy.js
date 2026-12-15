
function freezeSet(values) {
  const s = new Set(values);
  const blockMutation = () => {
    throw new TypeError('Cannot mutate frozen Set');
  };
  Object.defineProperties(s, {
    add: { value: blockMutation, writable: false, configurable: false },
    delete: { value: blockMutation, writable: false, configurable: false },
    clear: { value: blockMutation, writable: false, configurable: false },
  });
  return Object.freeze(s);
}

function getItemMetaPath(item) {
  if (!item) return '';
  return String(item.metadata || item.itemPath || item.path || '');
}

export const STACKABLE_OR_VALUABLE_CLASSES = freezeSet([
  'StackableCurrency',
  'Currency',
  'DelveStackableSocketableCurrency',
  'SoulCore',
  'UncutSkillGem',
  'UncutSkillGemStackable',
  'UncutSupportGem',
  'UncutSupportGemStackable',
  'UncutReservationGem',
  'UncutReservationGemStackable',
  'UncutGem',
  'PinnacleKey',
  'PinnacleKeyStackable',
  'VaultKey',
  'Expedition2Logbooks',
  'ExpeditionLogbook',
  'TowerAugmentation',
  'TowerAugment',
  'MapFragments',
  'MapFragment',
  'AtlasCurrency',
  'Breachstone',
  'ItemisedSanctum',
  'Omen',
  'Relic',
  'SanctumSpecialRelic',
  'UltimatumKey',
  'BrequelFruit',
  'AssassinCoin',
  'Incursion',
  'IncursionMedallion',
  'IncursionArm',
  'IncursionLeg',
  'UtilityFlask',
  'Talisman',
  'Incubator',
  'IncubatorStackable',
  'DivinationCard',
  'Waystone',
  'Map',
]);

export const CURRENCY_EQUIVALENT_CLASSES = freezeSet([
  'StackableCurrency',
  'Currency',
  'DelveStackableSocketableCurrency',
  'SoulCore',
  'UncutSkillGemStackable',
  'UncutSupportGemStackable',
  'UncutReservationGemStackable',
  'PinnacleKeyStackable',
  'VaultKey',
  'MapFragments',
  'MapFragment',
  'AtlasCurrency',
  'Breachstone',
  'Omen',
  'BrequelFruit',
  'AssassinCoin',
]);

export const JEWEL_CLASSES = freezeSet(['Jewel', 'AbyssJewel']);
export const TABLET_CLASSES = freezeSet(['TowerAugmentation', 'TowerAugment']);
export const LOGBOOK_CLASSES = freezeSet(['Expedition2Logbooks', 'ExpeditionLogbook']);
export const WAYSTONE_CLASSES = freezeSet(['Waystone', 'Map', 'MapKey']);
export const CHARM_CLASSES = freezeSet(['UtilityFlask']);
export const INCURSION_LIMB_CLASSES = freezeSet(['IncursionArm', 'IncursionLeg']);
export const SANCTUM_COIN_CLASSES = freezeSet(['ItemisedSanctum']);

export const EXPEDITION_SAGA_PATHS = freezeSet([
  "Metadata/Items/Expedition/Expedition2LogbookMedved",
  "Metadata/Items/Expedition/Expedition2LogbookOlroth",
  "Metadata/Items/Expedition/Expedition2LogbookSpecial",
  "Metadata/Items/Expedition/Expedition2LogbookUhtred",
  "Metadata/Items/Expedition/Expedition2LogbookVorana",
]);

export const EXPEDITION_SAGA_PATH_RX = /\/Expedition\/Expedition2Logbook(?:Special|Medved|Vorana|Uhtred|Olroth)\b/i;

export const TABLET_PATH_TO_NAME = Object.freeze({
  GenericAugment: "Irradiated Precursor Tablet",
  MapBossAugment: "Overseer Precursor Tablet",
  BreachAugment: "Breach Precursor Tablet",
  DeliriumAugment: "Delirium Precursor Tablet",
  ExpeditionAugment: "Expedition Precursor Tablet",
  RitualAugment: "Ritual Precursor Tablet",
  AbyssAugment: "Abyss Precursor Tablet",
  IncursionAugment: "Temple Tablet",
  UniqueAugment: "Unique Precursor Tablet",
});

export const VALUABLE_METADATA_RX = new RegExp(
  [
    '/SoulCores/',
    '/Gems/.*Uncut',
    '/Pinnacle/|PinnacleKey\\b',
    '/VaultKey',
    '/Expedition/',
    '/TowerAugment/',
    '/MapFragments/',
    '/Sanctum/',
    '/Ultimatum/',
    '/Relics/',
    '/AssassinCoins/',
    '/Brequel/',
    '/Incursion/',
    '/MaligarosPerfectionArm',
    '/Talismans/',
    '/Currency/(?:CurrencyBreach|CurrencyAffliction|CurrencyOmen|CurrencyRunes|CurrencyCatalyst)',
  ].join('|'),
  'i'
);

const _hasOwn = Object.prototype.hasOwnProperty;

export const AUGMENT_SUBTYPES = Object.freeze(['Rune', 'SoulCore', 'Idol', 'AbyssalEye', 'CongealedMist']);

export const AUGMENT_SUBTYPE_LABELS = Object.freeze({
  Rune: 'Rune',
  SoulCore: 'Soul Core',
  Idol: 'Idol',
  AbyssalEye: 'Abyssal Eye',
  CongealedMist: 'Congealed Mist',
});

const AUGMENT_CODE_TO_TYPE = Object.freeze({
  R: 'Rune',
  S: 'SoulCore',
  I: 'Idol',
  A: 'AbyssalEye',
  C: 'CongealedMist',
});

const PACKED_AUGMENTS = [
  "AmanamusGaze\tAmanamu's Gaze\tA|AugmentAnoint\tRaven-Touched Shard\tC|CarvedCunning\tCarved Cunning\tI",
  "CarvedMajesty\tCarved Majesty\tI|CarvedMischief\tCarved Mischief\tI|CarvedTenacity\tCarved Tenacity\tI",
  "EmergentInstinct\tEmergent Instinct\tR|EmergentPossibility\tEmergent Possibility\tR",
  "EmergentProtection\tEmergent Protection\tR|EmergentVigour\tEmergent Vigour\tR",
  "IdolCorrupted1\tIdol of the Sycophant\tI|IdolCorrupted2\tIdol of the Martyr\tI",
  "IdolCorrupted3\tIdol of the Pharisee\tI|IdolHawk\tHawk Idol\tI|IdolPanther\tPanther Idol\tI",
  "IdolSpecial1\tIdol of Greust\tI|IdolSpecial2\tIdol of Yeena\tI|IdolSpecial3\tIdol of Eramir\tI",
  "IdolSpecial4\tIdol of Oak\tI|IdolSpecial5\tIdol of Alira\tI|IdolSpecial6\tIdol of Kraityn\tI",
  "IdolSpecial7\tIdol of Silk\tI|IdolStoat\tStoat Idol\tI|KurgalsGaze\tKurgal's Gaze\tA|RuneAccuracy\tVision Rune\tR",
  "RuneAccuracyGreater\tGreater Vision Rune\tR|RuneAccuracyLesser\tLesser Vision Rune\tR",
  "RuneAccuracyPerfect\tPerfect Vision Rune\tR|RuneCold\tGlacial Rune\tR|RuneColdGreater\tGreater Glacial Rune\tR",
  "RuneColdLesser\tLesser Glacial Rune\tR|RuneColdPerfect\tPerfect Glacial Rune\tR",
  "RuneConvertChaos\tBetrayal of Aldur\tR|RuneConvertCold\tBreath of Aldur\tR|RuneConvertFire\tPassion of Aldur\tR",
  "RuneConvertLightning\tIre of Aldur\tR|RuneDexterity\tAdept Rune\tR|RuneDexterityGreater\tGreater Adept Rune\tR",
  "RuneDexterityLesser\tLesser Adept Rune\tR|RuneDexterityPerfect\tPerfect Adept Rune\tR|RuneEnhance\tIron Rune\tR",
  "RuneEnhanceGreater\tGreater Iron Rune\tR|RuneEnhanceLesser\tLesser Iron Rune\tR",
  "RuneEnhancePerfect\tPerfect Iron Rune\tR|RuneFire\tDesert Rune\tR|RuneFireGreater\tGreater Desert Rune\tR",
  "RuneFireLesser\tLesser Desert Rune\tR|RuneFirePerfect\tPerfect Desert Rune\tR|RuneIntelligence\tResolve Rune\tR",
  "RuneIntelligenceGreater\tGreater Resolve Rune\tR|RuneIntelligenceLesser\tLesser Resolve Rune\tR",
  "RuneIntelligencePerfect\tPerfect Resolve Rune\tR|RuneLife\tBody Rune\tR|RuneLifeGreater\tGreater Body Rune\tR",
  "RuneLifeLesser\tLesser Body Rune\tR|RuneLifePerfect\tPerfect Body Rune\tR|RuneLifeRecovery\tRebirth Rune\tR",
  "RuneLifeRecoveryGreater\tGreater Rebirth Rune\tR|RuneLifeRecoveryLesser\tLesser Rebirth Rune\tR",
  "RuneLifeRecoveryPerfect\tPerfect Rebirth Rune\tR|RuneLightning\tStorm Rune\tR",
  "RuneLightningGreater\tGreater Storm Rune\tR|RuneLightningLesser\tLesser Storm Rune\tR",
  "RuneLightningPerfect\tPerfect Storm Rune\tR|RuneMana\tMind Rune\tR|RuneManaGreater\tGreater Mind Rune\tR",
  "RuneManaLesser\tLesser Mind Rune\tR|RuneManaPerfect\tPerfect Mind Rune\tR|RuneManaRecovery\tInspiration Rune\tR",
  "RuneManaRecoveryGreater\tGreater Inspiration Rune\tR|RuneManaRecoveryLesser\tLesser Inspiration Rune\tR",
  "RuneManaRecoveryPerfect\tPerfect Inspiration Rune\tR|RuneOfTheAncients1\tAncient Rune of Splinters\tR",
  "RuneOfTheAncients10\tAncient Rune of the Horde\tR|RuneOfTheAncients11\tAncient Rune of Animosity\tR",
  "RuneOfTheAncients12\tAncient Rune of Detonation\tR|RuneOfTheAncients13\tAncient Rune of Retaliation\tR",
  "RuneOfTheAncients14\tRune of Vitality\tR|RuneOfTheAncients15\tRune of the Hunt\tR",
  "RuneOfTheAncients16\tRune of Liberation\tR|RuneOfTheAncients17\tRune of Culmination\tR",
  "RuneOfTheAncients18\tRune of Renown\tR|RuneOfTheAncients19\tRune of Accumulation\tR",
  "RuneOfTheAncients2\tAncient Rune of Dueling\tR|RuneOfTheAncients20\tRune of Foundations\tR",
  "RuneOfTheAncients21\tRune of the Prism\tR|RuneOfTheAncients22\tRune of the Blossom\tR",
  "RuneOfTheAncients23\tRune of Consistency\tR|RuneOfTheAncients24\tRune of Reach\tR",
  "RuneOfTheAncients25\tRune of Vital Flame\tR|RuneOfTheAncients26\tRune of Confrontation\tR",
  "RuneOfTheAncients27\tAncient Rune of Extraction\tR|RuneOfTheAncients28\tAncient Rune of Blades\tR",
  "RuneOfTheAncients29\tAncient Rune of Mechanism\tR|RuneOfTheAncients3\tAncient Rune of the Titan\tR",
  "RuneOfTheAncients4\tAncient Rune of Shattering\tR|RuneOfTheAncients5\tAncient Rune of Prowess\tR",
  "RuneOfTheAncients6\tAncient Rune of Control\tR|RuneOfTheAncients7\tAncient Rune of Discovery\tR",
  "RuneOfTheAncients8\tAncient Rune of Decay\tR|RuneOfTheAncients9\tAncient Rune of Witchcraft\tR",
  "RuneOlrothsLegacyAdoniasEgo\tLegacy of Adonia's Ego\tR|RuneOlrothsLegacyAegisAurora\tLegacy of Aegis Aurora\tR",
  "RuneOlrothsLegacyAlkemEira\tLegacy of Alkem Eira\tR",
  "RuneOlrothsLegacyAmorMandragora\tLegacy of Amor Mandragora\tR|RuneOlrothsLegacyAshrend\tLegacy of Ashrend\tR",
  "RuneOlrothsLegacyBlackbraid\tLegacy of Blackbraid\tR|RuneOlrothsLegacyBluetongue\tLegacy of Bluetongue\tR",
  "RuneOlrothsLegacyBrainRattler\tLegacy of Brain Rattler\tR|RuneOlrothsLegacyBramblejack\tLegacy of Bramblejack\tR",
  "RuneOlrothsLegacyBriarpatch\tLegacy of Briarpatch\tR|RuneOlrothsLegacyBriskwrap\tLegacy of Briskwrap\tR",
  "RuneOlrothsLegacyBristleboar\tLegacy of Bristleboar\tR",
  "RuneOlrothsLegacyBrynhandsMark\tLegacy of Brynhand's Mark\tR|RuneOlrothsLegacyBushwhack\tLegacy of Bushwhack\tR",
  "RuneOlrothsLegacyCandlemaker\tLegacy of Candlemaker\tR",
  "RuneOlrothsLegacyChernobogsPillar\tLegacy of Chernobog's Pillar\tR",
  "RuneOlrothsLegacyCrownofThorns\tLegacy of Crown of Thorns\tR",
  "RuneOlrothsLegacyCursecarver\tLegacy of Cursecarver\tR|RuneOlrothsLegacyDeathblow\tLegacy of Deathblow\tR",
  "RuneOlrothsLegacyDeidbell\tLegacy of Deidbell\tR|RuneOlrothsLegacyDionadair\tLegacy of Dionadair\tR",
  "RuneOlrothsLegacyDuality\tLegacy of Duality\tR|RuneOlrothsLegacyDunkelhalt\tLegacy of Dunkelhalt\tR",
  "RuneOlrothsLegacyDuskVigil\tLegacy of Dusk Vigil\tR|RuneOlrothsLegacyEdyrnsTusks\tLegacy of Edyrn's Tusks\tR",
  "RuneOlrothsLegacyElevore\tLegacy of Elevore\tR|RuneOlrothsLegacyEriansCobble\tLegacy of Erian's Cobble\tR",
  "RuneOlrothsLegacyErvigsCane\tLegacy of Ervig's Cane\tR",
  "RuneOlrothsLegacyEyesOfTheRunefather\tLegacy of Eyes of the Runefather\tR",
  "RuneOlrothsLegacyEzomytePeak\tLegacy of Ezomyte Peak\tR|RuneOlrothsLegacyFacebreaker\tLegacy of Facebreaker\tR",
  "RuneOlrothsLegacyFoxshade\tLegacy of Foxshade\tR|RuneOlrothsLegacyGatecrasher\tLegacy of Gatecrasher\tR",
  "RuneOlrothsLegacyGreentusk\tLegacy of Greentusk\tR|RuneOlrothsLegacyGreymake\tLegacy of Greymake\tR",
  "RuneOlrothsLegacyHoghunt\tLegacy of Hoghunt\tR|RuneOlrothsLegacyHornsofBynden\tLegacy of Horns of Brynden\tR",
  "RuneOlrothsLegacyHrimnorsHymn\tLegacy of Hrimnor's Hymn\tR|RuneOlrothsLegacyIronbound\tLegacy of Ironbound\tR",
  "RuneOlrothsLegacyKeeperoftheArc\tLegacy of Keeper of the Arc\tR",
  "RuneOlrothsLegacyKingsguard\tLegacy of Kingsguard\tR|RuneOlrothsLegacyLegionstride\tLegacy of Legionstride\tR",
  "RuneOlrothsLegacyLifesprig\tLegacy of Lifesprig\tR|RuneOlrothsLegacyMjölner\tLegacy of Mjölner\tR",
  "RuneOlrothsLegacyNorthpaw\tLegacy of Northpaw\tR|RuneOlrothsLegacyOaksworn\tLegacy of Oaksworn\tR",
  "RuneOlrothsLegacyObernsBastion\tLegacy of Obern's Bastion\tR",
  "RuneOlrothsLegacyOlrovasara\tLegacy of Olrovasara\tR|RuneOlrothsLegacyQuillRain\tLegacy of Quill Rain\tR",
  "RuneOlrothsLegacyRedbeak\tLegacy of Redbeak\tR|RuneOlrothsLegacyRondeldeEzo\tLegacy of Rondel de Ezo\tR",
  "RuneOlrothsLegacyRuneseekersCall\tLegacy of Runeseeker's Call\tR",
  "RuneOlrothsLegacySerlesGrit\tLegacy of Serle's Grit\tR|RuneOlrothsLegacySeskesSpoon\tLegacy of Seske's Spoon\tR",
  "RuneOlrothsLegacyShiversting\tLegacy of Shiversting\tR",
  "RuneOlrothsLegacySpitefulFloret\tLegacy of Spiteful Floret\tR",
  "RuneOlrothsLegacyStarkonjasHead\tLegacy of Starkonja's Head\tR|RuneOlrothsLegacySvalinn\tLegacy of Svalinn\tR",
  "RuneOlrothsLegacyTheBloodThorn\tLegacy of The Blood Thorn\tR",
  "RuneOlrothsLegacyTheFallenFormation\tLegacy of The Fallen Formation\tR",
  "RuneOlrothsLegacyTheKnight-errant\tLegacy of The Knight-errant\tR",
  "RuneOlrothsLegacyTheSentry\tLegacy of The Sentry\tR",
  "RuneOlrothsLegacyTheSmilingKnight\tLegacy of The Smiling Knight\tR",
  "RuneOlrothsLegacyTheUnleashed\tLegacy of The Unleashed\tR",
  "RuneOlrothsLegacyTheVileKnight\tLegacy of The Vile Knight\tR",
  "RuneOlrothsLegacyTrampletoe\tLegacy of Trampletoe\tR|RuneOlrothsLegacyTrenchtimbre\tLegacy of Trenchtimbre\tR",
  "RuneOlrothsLegacyTwistedEmpyrean\tLegacy of Twisted Empyrean\tR",
  "RuneOlrothsLegacyTyrannysGrip\tLegacy of Tyranny's Grip\tR|RuneOlrothsLegacyWanderlust\tLegacy of Wanderlust\tR",
  "RuneOlrothsLegacyWingsofCaelyn\tLegacy of Wings of Caelyn\tR",
  "RuneOlrothsLegacyWintersBite\tLegacy of Winter's Bite\tR|RuneOlrothsLegacyWulfsbane\tLegacy of Wulfsbane\tR",
  "RunePhysical\tTempered Rune\tR|RunePhysicalGreater\tGreater Tempered Rune\tR",
  "RunePhysicalLesser\tLesser Tempered Rune\tR|RuneSpecial1\tGreater Rune of Leadership\tR",
  "RuneSpecial10\tCraiceann's Rune of Warding\tR|RuneSpecial11\tSaqawal's Rune of Memory\tR",
  "RuneSpecial12\tSaqawal's Rune of Erosion\tR|RuneSpecial13\tFarrul's Rune of the Hunt\tR",
  "RuneSpecial14\tCraiceann's Rune of Recovery\tR|RuneSpecial15\tCourtesan Mannan's Rune of Cruelty\tR",
  "RuneSpecial16\tThane Grannell's Rune of Mastery\tR|RuneSpecial17\tFenumus' Rune of Spinning\tR",
  "RuneSpecial18\tCountess Seske's Rune of Archery\tR|RuneSpecial19\tThane Girt's Rune of Wildness\tR",
  "RuneSpecial2\tGreater Rune of Tithing\tR|RuneSpecial20\tFenumus' Rune of Draining\tR",
  "RuneSpecial21\tThane Myrk's Rune of Summer\tR|RuneSpecial22\tLady Hestra's Rune of Winter\tR",
  "RuneSpecial23\tThane Leld's Rune of Spring\tR|RuneSpecial24\tThe Greatwolf's Rune of Claws\tR",
  "RuneSpecial25\tThe Greatwolf's Rune of Willpower\tR|RuneSpecial3\tGreater Rune of Alacrity\tR",
  "RuneSpecial4\tGreater Rune of Nobility\tR|RuneSpecial5\tHedgewitch Assandra's Rune of Wisdom\tR",
  "RuneSpecial6\tSaqawal's Rune of the Sky\tR|RuneSpecial7\tFenumus' Rune of Agony\tR",
  "RuneSpecial8\tFarrul's Rune of Grace\tR|RuneSpecial9\tFarrul's Rune of the Chase\tR|RuneStrength\tRobust Rune\tR",
  "RuneStrengthGreater\tGreater Robust Rune\tR|RuneStrengthLesser\tLesser Robust Rune\tR",
  "RuneStrengthPerfect\tPerfect Robust Rune\tR|RuneStun\tStone Rune\tR|RuneStunGreater\tGreater Stone Rune\tR",
  "RuneStunLesser\tLesser Stone Rune\tR|RuneStunPerfect\tPerfect Stone Rune\tR|RuneUpgrade\tMasterwork Rune\tR",
  "RuneWard1Greater\tGreater Ward Rune\tR|RuneWard1Lesser\tLesser Ward Rune\tR|RuneWard1Normal\tWard Rune\tR",
  "RuneWard1Perfect\tPerfect Ward Rune\tR|RuneWard2Greater\tGreater Charging Rune\tR",
  "RuneWard2Lesser\tLesser Charging Rune\tR|RuneWard2Normal\tCharging Rune\tR",
  "RuneWard2Perfect\tPerfect Charging Rune\tR|RuneWardSpecial1\tWarding Rune of Reinforcement\tR",
  "RuneWardSpecial10\tWarding Rune of Stability\tR|RuneWardSpecial13\tWarding Rune of Glancing\tR",
  "RuneWardSpecial14\tWarding Rune of Heart\tR|RuneWardSpecial15\tWarding Rune of Nourishment\tR",
  "RuneWardSpecial16\tWarding Rune of Annihilation\tR|RuneWardSpecial18\tWarding Rune of Armature\tR",
  "RuneWardSpecial19\tWarding Rune of Obsession\tR|RuneWardSpecial2\tWarding Rune of Protection\tR",
  "RuneWardSpecial20\tWarding Rune of Equinox\tR|RuneWardSpecial21\tWarding Rune of Salvaging\tR",
  "RuneWardSpecial23\tWarding Rune of Bodyguards\tR|RuneWardSpecial24\tWarding Rune of Hollowing\tR",
  "RuneWardSpecial3\tWarding Rune of Disintegration\tR|RuneWardSpecial4\tWarding Rune of Desperation\tR",
  "RuneWardSpecial8\tWarding Rune of Symbiosis\tR|RuneWardSpecial9\tWarding Rune of Courage\tR",
  "RuneWarpingAdditionalCraftedMod\tAstrid's Creativity\tR|RuneWarpingAdditionalSuffix\tSerle's Triumph\tR",
  "RuneWarpingBerserkerInfluence\tVorana's Carnage\tR|RuneWarpingCreateJewelSocket\tCadigan's Epiphany\tR",
  "RuneWarpingDecayInfluence\tKatla's Gloom\tR|RuneWarpingDestructionInfluence\tThrud's Might\tR",
  "RuneWarpingMarksmanInfluence\tKolr's Hunt\tR|RuneWarpingOlrothsLegacy\tAldur's Legacy\tR",
  "RuneWarpingSoulInfluence\tMedved's Tending\tR|RuneWarpingTimeInfluence\tUhtred's Sidereus\tR",
  "SoulCoreBleed\tSoul Core of Opiloti\tS|SoulCoreChaos\tSoul Core of Tacati\tS|SoulCoreCrit\tSoul Core of Ticaba\tS",
  "SoulCoreDexterity\tSoul Core of Cholotl\tS|SoulCoreElemental\tSoul Core of Topotante\tS",
  "SoulCoreEnlighten\tSoul Core of Citaqualotl\tS|SoulCoreFreeze\tSoul Core of Tzamoto\tS",
  "SoulCoreIgnite\tSoul Core of Puhuarte\tS|SoulCoreIntelligence\tSoul Core of Zantipi\tS",
  "SoulCoreLight\tSoul Core of Azcapa\tS|SoulCoreMaxLife\tSoul Core of Jiquani\tS",
  "SoulCoreMaxMana\tSoul Core of Zalatl\tS|SoulCoreShock\tSoul Core of Xopec\tS",
  "SoulCoreSpecial1\tHayoxi's Soul Core of Heatproofing\tS|SoulCoreSpecial10\tXopec's Soul Core of Power\tS",
  "SoulCoreSpecial11\tEstazunti's Soul Core of Convalescence\tS",
  "SoulCoreSpecial12\tTacati's Soul Core of Affliction\tS|SoulCoreSpecial13\tCholotl's Soul Core of War\tS",
  "SoulCoreSpecial14\tCitaqualotl's Soul Core of Foulness\tS|SoulCoreSpecial15\tXipocado's Soul Core of Dominion\tS",
  "SoulCoreSpecial16\tJiquani's Soul Core of Automation\tS|SoulCoreSpecial17\tJiquani's Soul Core of Malediction\tS",
  "SoulCoreSpecial18\tJiquani's Soul Core of Targeting\tS|SoulCoreSpecial19\tJiquani's Soul Core of Rallying\tS",
  "SoulCoreSpecial2\tZalatl's Soul Core of Insulation\tS|SoulCoreSpecial20\tJiquani's Soul Core of Radiance\tS",
  "SoulCoreSpecial21\tJiquani's Soul Core of Severing\tS|SoulCoreSpecial22\tJiquani's Soul Core of Rippling\tS",
  "SoulCoreSpecial23\tJiquani's Soul Core of Quaking\tS|SoulCoreSpecial24\tJiquani's Soul Core of Munitions\tS",
  "SoulCoreSpecial25\tJiquani's Soul Core of Snares\tS|SoulCoreSpecial26\tJiquani's Soul Core of Abundance\tS",
  "SoulCoreSpecial27\tJiquani's Soul Core of Squalls\tS|SoulCoreSpecial28\tJiquani's Soul Core of Thundering\tS",
  "SoulCoreSpecial29\tAtziri's Soul Core of Devotion\tS|SoulCoreSpecial3\tTopotante's Soul Core of Dampening\tS",
  "SoulCoreSpecial30\tAtziri's Soul Core of Vitality\tS|SoulCoreSpecial31\tAtziri's Soul Core of Alacrity\tS",
  "SoulCoreSpecial32\tAtziri's Soul Core of Inoculation\tS|SoulCoreSpecial4\tAtmohua's Soul Core of Retreat\tS",
  "SoulCoreSpecial5\tQuipolatl's Soul Core of Flow\tS|SoulCoreSpecial6\tTzamoto's Soul Core of Ferocity\tS",
  "SoulCoreSpecial7\tUromoti's Soul Core of Attenuation\tS|SoulCoreSpecial8\tOpiloti's Soul Core of Assault\tS",
  "SoulCoreSpecial9\tGuatelitzi's Soul Core of Endurance\tS|SoulCoreSpeed\tSoul Core of Quipolatl\tS",
  "SoulCoreStrength\tSoul Core of Atmohua\tS|SoulCoreVision\tSoul Core of Vizoma\tS|TalismanBear\tBear Idol\tI",
  "TalismanBoar\tBoar Idol\tI|TalismanCat\tCat Idol\tI|TalismanFox\tFox Idol\tI|TalismanMonkey\tPrimate Idol\tI",
  "TalismanOwl\tOwl Idol\tI|TalismanOx\tOx Idol\tI|TalismanRabbit\tRabbit Idol\tI|TalismanSnake\tSnake Idol\tI",
  "TalismanSpecial1\tIdol of Sirrius\tI|TalismanSpecial2\tIdol of Thruldana\tI|TalismanSpecial3\tIdol of Grold\tI",
  "TalismanSpecial4\tIdol of Eeshta\tI|TalismanSpecial5\tIdol of Egrin\tI|TalismanSpecial6\tIdol of Maxarius\tI",
  "TalismanSpecial7\tIdol of Ralakesh\tI|TalismanStag\tStag Idol\tI|TalismanWolf\tWolf Idol\tI",
  "TecrodsGaze\tTecrod's Gaze\tA|ThesisOfBlood\tGuatelitzi's Thesis\tS|ThesisOfExperiments\tQuipolatl's Thesis\tS",
  "ThesisOfSacrifice\tCitaqualotl's Thesis\tS|ThesisOfSouls\tJiquani's Thesis\tS|UlamansGaze\tUlaman's Gaze\tA",
].join('|');

const _augKeyMap = Object.create(null);
const _augNameMap = Object.create(null);
{
  const records = PACKED_AUGMENTS.split('|');
  for (let i = 0; i < records.length; i++) {
    const rec = records[i];
    if (!rec) continue;
    const parts = rec.split('\t');
    if (parts.length < 3) continue;
    const subtype = _hasOwn.call(AUGMENT_CODE_TO_TYPE, parts[2]) ? AUGMENT_CODE_TO_TYPE[parts[2]] : '';
    if (!subtype) continue;
    _augKeyMap[parts[0]] = subtype;
    _augNameMap[parts[1].toLowerCase()] = subtype;
  }
}

export const AUGMENT_SUBTYPE_BY_KEY = Object.freeze(_augKeyMap);
export const AUGMENT_SUBTYPE_BY_NAME = Object.freeze(_augNameMap);

export function classifyAugment(itemOrKeyOrName) {
  if (!itemOrKeyOrName) return '';
  if (typeof itemOrKeyOrName === 'string') {
    const raw = itemOrKeyOrName.trim();
    if (!raw) return '';
    const norm = raw.replace(/\\/g, '/');
    const stem = norm.indexOf('/') >= 0 ? norm.slice(norm.lastIndexOf('/') + 1) : norm;
    if (AUGMENT_SUBTYPE_BY_KEY[stem]) return AUGMENT_SUBTYPE_BY_KEY[stem];
    const low = raw.toLowerCase();
    if (AUGMENT_SUBTYPE_BY_NAME[low]) return AUGMENT_SUBTYPE_BY_NAME[low];
    return '';
  }
  const meta = getItemMetaPath(itemOrKeyOrName).replace(/\\/g, '/');
  if (meta) {
    const stem = meta.indexOf('/') >= 0 ? meta.slice(meta.lastIndexOf('/') + 1) : meta;
    if (AUGMENT_SUBTYPE_BY_KEY[stem]) return AUGMENT_SUBTYPE_BY_KEY[stem];
  }
  const name = String(itemOrKeyOrName.baseName || itemOrKeyOrName.name || itemOrKeyOrName.fullName || '')
    .trim()
    .toLowerCase();
  if (name && AUGMENT_SUBTYPE_BY_NAME[name]) return AUGMENT_SUBTYPE_BY_NAME[name];
  return '';
}

export function getAugmentSubtypeLabel(subtype) {
  const key = String(subtype || '');
  return _hasOwn.call(AUGMENT_SUBTYPE_LABELS, key) ? AUGMENT_SUBTYPE_LABELS[key] : '';
}

export function isGoldCoinItem(item) {
  if (!item) return false;
  const meta = getItemMetaPath(item);
  if (/\/GoldCoin$/i.test(meta) || meta === 'Metadata/Items/Currency/GoldCoin') return true;
  const name = String(item.baseName || item.name || '').trim();
  return name === 'Gold' && (!item.itemClass || item.itemClass === 'StackableCurrency' || item.itemClass === 'Currency');
}

export function isTabletItem(item) {
  if (!item) return false;
  const cls = String(item.itemClass || '');
  if (TABLET_CLASSES.has(cls)) return true;
  const meta = getItemMetaPath(item);
  return /\/TowerAugment\//i.test(meta);
}

export function isLogbookItem(item) {
  if (!item) return false;
  const cls = String(item.itemClass || '');
  if (LOGBOOK_CLASSES.has(cls)) return true;
  const meta = getItemMetaPath(item);
  return EXPEDITION_SAGA_PATHS.has(meta) || EXPEDITION_SAGA_PATH_RX.test(meta);
}

export function isCharmItem(item) {
  if (!item) return false;
  const cls = String(item.itemClass || '');
  if (CHARM_CLASSES.has(cls)) return true;
  const meta = getItemMetaPath(item);
  return /\/Flasks\/(?:FourCharm|Charm)/i.test(meta);
}

export function isWaystoneT15Plus(item) {
  if (!item) return false;
  const cls = String(item.itemClass || '');
  const meta = getItemMetaPath(item);
  const name = String(item.fullName || item.name || item.baseName || '');
  const isWaystone =
    WAYSTONE_CLASSES.has(cls) ||
    /\/Waystones?\//i.test(meta) ||
    /\/Maps\/(?:MapKeyTier|EndgameMap)\d+/i.test(meta) ||
    /\bWaystone\b/i.test(name);
  if (!isWaystone) return false;

  const tier = getWaystoneTier(item);
  return tier >= 15;
}

export function getWaystoneTier(item) {
  if (!item) return 0;
  if (typeof item.mapTier === 'number' && item.mapTier > 0) return item.mapTier;
  if (typeof item.waystoneTier === 'number' && item.waystoneTier > 0) return item.waystoneTier;
  const name = String(item.fullName || item.name || item.baseName || '');
  const m = name.match(/(?:\(|^|\s)Tier\s*(\d+)/i);
  if (m) return parseInt(m[1], 10);
  const meta = getItemMetaPath(item);
  const mm = meta.match(/(?:MapKeyTier|EndgameMap|WaystoneTier|Waystone_?)(\d+)/i);
  return mm ? parseInt(mm[1], 10) : 0;
}

export function getTabletNameFromMetadata(metadata) {
  const meta = String(metadata || '').replace(/\\/g, '/');
  const m = meta.match(/TowerAugment\/([^/]+)$/i);
  if (m && _hasOwn.call(TABLET_PATH_TO_NAME, m[1])) return TABLET_PATH_TO_NAME[m[1]];
  for (const [k, label] of Object.entries(TABLET_PATH_TO_NAME)) {
    if (meta.includes(k)) return label;
  }
  return '';
}

const NON_VALUABLE_SCROLL_RX = /\/Currency\/(?:CurrencyIdentification|CurrencyPortal)\b/i;
const CURRENCY_METADATA_RX = /\/Currency\//i;

export function isValuableByTaxonomy(item) {
  if (!item || isGoldCoinItem(item)) return false;
  const cls = String(item.itemClass || '');
  const meta = getItemMetaPath(item);
  if (NON_VALUABLE_SCROLL_RX.test(meta)) return false;
  if (STACKABLE_OR_VALUABLE_CLASSES.has(cls)) {
    if (WAYSTONE_CLASSES.has(cls)) return isWaystoneT15Plus(item);
    return true;
  }
  if (isWaystoneT15Plus(item)) return true;
  if (CURRENCY_METADATA_RX.test(meta)) return true;
  if (EXPEDITION_SAGA_PATH_RX.test(meta) || VALUABLE_METADATA_RX.test(meta)) return true;
  return false;
}

export function isStashDumpKeep(item) {
  if (!item || isGoldCoinItem(item)) return false;
  const cls = String(item.itemClass || '');
  const meta = getItemMetaPath(item);
  if (NON_VALUABLE_SCROLL_RX.test(meta)) return false;
  if (
    STACKABLE_OR_VALUABLE_CLASSES.has(cls) ||
    JEWEL_CLASSES.has(cls) ||
    LOGBOOK_CLASSES.has(cls) ||
    TABLET_CLASSES.has(cls) ||
    CHARM_CLASSES.has(cls) ||
    INCURSION_LIMB_CLASSES.has(cls) ||
    SANCTUM_COIN_CLASSES.has(cls)
  ) {
    return true;
  }
  return (
    CURRENCY_METADATA_RX.test(meta) ||
    /\/Jewels\//i.test(meta) ||
    isCharmItem(item) ||
    EXPEDITION_SAGA_PATH_RX.test(meta) ||
    VALUABLE_METADATA_RX.test(meta) ||
    isWaystoneT15Plus(item)
  );
}

export default {
  STACKABLE_OR_VALUABLE_CLASSES,
  CURRENCY_EQUIVALENT_CLASSES,
  JEWEL_CLASSES,
  TABLET_CLASSES,
  LOGBOOK_CLASSES,
  WAYSTONE_CLASSES,
  CHARM_CLASSES,
  INCURSION_LIMB_CLASSES,
  SANCTUM_COIN_CLASSES,
  EXPEDITION_SAGA_PATHS,
  EXPEDITION_SAGA_PATH_RX,
  TABLET_PATH_TO_NAME,
  VALUABLE_METADATA_RX,
  AUGMENT_SUBTYPES,
  AUGMENT_SUBTYPE_LABELS,
  AUGMENT_SUBTYPE_BY_KEY,
  AUGMENT_SUBTYPE_BY_NAME,
  classifyAugment,
  getAugmentSubtypeLabel,
  isGoldCoinItem,
  isTabletItem,
  isLogbookItem,
  isCharmItem,
  isWaystoneT15Plus,
  getWaystoneTier,
  getTabletNameFromMetadata,
  isValuableByTaxonomy,
  isStashDumpKeep,
};
