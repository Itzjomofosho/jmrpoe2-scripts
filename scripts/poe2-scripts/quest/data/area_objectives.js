
export const AREA_OBJECTIVES = Object.freeze({
  G1_12: Object.freeze([
    Object.freeze({ name: 'Small Ritual Altars', kind: 'object', match: 'CanopyRitualAltar', count: 3,
      flags: [['CanopyThirdRitualComplete', 4786]] }),
    Object.freeze({ name: 'Big Ritual Altar', kind: 'object', match: 'CanopyBossRitualAltar', count: 1,
      flags: [['CanopyQuestBossAltarSeen', 2990]] }),
    Object.freeze({ name: 'Summon Finn (King in the Mists)', kind: 'object', match: 'SummonFinnBoss', count: 1,
      flags: [['CanopyQuestBossAltarSeen', 2990]] }),
    Object.freeze({ name: 'The King in the Mists', kind: 'monster', match: 'VoodooKingBoss2', count: 1,
      flags: [['CanopyQuestBossDefeated', 2991]] }),
  ]),
  G3_6_1: Object.freeze([
    Object.freeze({ name: 'Small Soul Cores', kind: 'item', match: 'VaalKeyGem*', count: 2,
      flags: [['SmallSoulCoreUsed1', 4809], ['SmallSoulCoreUsed4', 4881]] }),
    Object.freeze({ name: 'Stone Altar (Entrance)', kind: 'object', match: 'KeyPedestal_Entrance', count: 1,
      flags: [['SmallSoulCoreUsed1', 4809]] }),
    Object.freeze({ name: 'Blackjaw, the Remnant', kind: 'monster', match: 'BlackJaw', count: 1,
      flags: [['SoulCoreConsumableUsed', 3785]] }),
    Object.freeze({ name: "Exit to Jiquani's Sanctum", kind: 'object', match: 'KeyPedestal_Exit', count: 1, flags: [] }),
  ]),
  G3_6_2: Object.freeze([
    Object.freeze({ name: 'Medium Soul Cores', kind: 'item', match: 'VaalKeyGemMedium*', count: 2,
      flags: [['MediumSoulCoreHeld', 3914], ['MediumSoulCoreHeld2', 4804]] }),
    Object.freeze({ name: 'Power Generators', kind: 'object', match: 'MachinariumGeneratorButton', count: 2,
      flags: [['MachinariumLowerPowerFirstGenerator', 4422], ['MediumSoulCoreUsed2', 4806]] }),
    Object.freeze({ name: 'Touch Large Soul Core', kind: 'object', match: 'BossPowerGem', count: 1,
      flags: [['MachinariumBossSeen', 3762]] }),
    Object.freeze({ name: 'Zicoatl, Warden of the Core', kind: 'monster', match: 'VaalStatueBoss', count: 1,
      flags: [['G3_6_2VaalStatueBossKilled', 4618]] }),
    Object.freeze({ name: 'Pickup Large Soul Core', kind: 'object', match: 'VaalPowerGem', count: 1,
      flags: [['VaalCrystalHeld', 3764]] }),
  ]),
  G4_2_2: Object.freeze([
    Object.freeze({ name: 'Captain Hartlin', kind: 'monster', match: 'CaptainRothBoss', count: 1,
      flags: [['Act4KalguuranVerisiumHeld', 4286]] }),
    Object.freeze({ name: 'Freya Hartlin', kind: 'monster', match: 'LilyRothMum', count: 1,
      flags: [['ImposterWomanPlayerReturnsWithVerisiumSeen', 4219]] }),
    Object.freeze({ name: 'Free Prisoner (Karui Prison Statue)', kind: 'object', match: 'KaruiPrisonStatue', count: 1,
      flags: [['G4_2_2-DeliriumEncounterPrisonerFreed', 4100]] }),
    Object.freeze({ name: 'Omniphobia, Fear Manifest', kind: 'monster', match: 'JourneyEndAfflictionDemonBoss', count: 1,
      flags: [['Act4DeliriumEncounterComplete', 4281]] }),
  ]),
  G4_4_1: Object.freeze([
    Object.freeze({ name: "Kaom's Trial (Fire Test)", kind: 'object', match: 'ArenaTotem_Kaom', count: 1,
      flags: [['EyeOfHinekoraKaomTrialSuccess', 234]] }),
    Object.freeze({ name: "Maata's Trial (Nature Test)", kind: 'object', match: 'ArenaTotem_Kiloava', count: 1,
      flags: [['EyeOfHinekoraMaataTrialSuccess', 235]] }),
    Object.freeze({ name: "Rakiata's Trial (Cold Test)", kind: 'object', match: 'ArenaTotem_Rakiata', count: 1,
      flags: [['EyeOfHinekoraRakiataTrialSuccess', 236]] }),
    Object.freeze({ name: 'Silent Hall Altar (Pay Respects)', kind: 'object', match: 'NavaliCorpse', count: 1,
      flags: [['NavaliCorpseActivated', 1762], ['NavaliFindBodyConvoSeen', 497]] }),
    Object.freeze({ name: 'Exit to Halls of the Dead', kind: 'exit', match: '', count: 1, flags: [] }),
  ]),
  G4_8b: Object.freeze([
    Object.freeze({ name: 'Destroy the Forcefield', kind: 'object', match: 'ChurchForcefieldDoor', count: 1,
      flags: [['AratasAmbushComplete', 340]] }),
    Object.freeze({ name: 'Evening Bell (Exalted)', kind: 'object', match: 'BellExalted', count: 1,
      flags: [['TwilightExaltedBellUsed', 5106]] }),
    Object.freeze({ name: 'Morning Bell (Regal)', kind: 'object', match: 'BellRegal', count: 1,
      flags: [['TwilightRegalBellUsed', 5107]] }),
    Object.freeze({ name: 'Torvian, Hand of the Saviour', kind: 'monster', match: 'TwilightOrderGuardBoss', count: 1,
      flags: [['G4_8bTwilightOrderBossKilled', 5208]] }),
    Object.freeze({ name: 'Exit to The Excavation', kind: 'exit', match: '', count: 1, flags: [] }),
  ]),
});

export const TITAN_SEAL_SWITCHES = Object.freeze(['titanvalley_switch', 'titanvalley_switch2', 'titanvalley_switch3']);
export const TITAN_SEAL_PORTALS = Object.freeze(['ancientseal1portal', 'ancientseal2portal', 'ancientseal3portal']);

export const G3_IN_THE_PAST_ROW = 3814;
export const G3_PAST_AREAS = Object.freeze(['G3_14', 'G3_16', 'G3_17']);
