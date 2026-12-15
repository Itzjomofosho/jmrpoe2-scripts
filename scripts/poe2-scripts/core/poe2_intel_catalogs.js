const _RX_H0 = /\.+$/g;
const _RX_H1 = /\s+/g;
const _RX_H2 = /[a-z0-9]/i;
const _RX_H3 = /_/g;
const _RX_H4 = /([a-z])([A-Z])/g;
const _RX_H5 = /([A-Za-z])([0-9])/g;
const _RX_H6 = /\s+[0-9]+$/g;
const _RX_H7 = /\b[a-z]/g;
const _RX_H8 = /[^a-z0-9]/g;
const _RX_H9 = /(?:^|_)(?:airlock|foyer|town|hideout|hub)(?:_|\d|$)/;
const _RX_H10 = /^(\d+)\s*[xX]\s+(.+)$/;
const _RX_H11 = /(\d+)%\s+increased\s+quantity\s+of\s+items/i;
const _RX_H12 = /(\d+)%\s+increased\s+rarity\s+of\s+items/i;
const _RX_H13 = /(\d+)%\s+increased\s+(?:monster\s+)?pack\s+size/i;
const _RX_H14 = /(\d+)%\s+increased\s+waystone\s+drop/i;
const _RX_H15 = /(\d+)%\s+increased\s+(?:number\s+of\s+)?magic\s+(?:monsters|packs)/i;
const _RX_H16 = /(\d+)%\s+increased\s+(?:number\s+of\s+)?rare\s+(?:monsters|packs)/i;
const _RX_H17 = /(\d+)%\s+increased\s+monster\s+potency/i;
const _RX_H18 = /(?:TormentedSpiritofthe|AzmeriWisp|WildwoodWisp)(.*)$/i;
const _RX_H19 = /SpiritOfThe([A-Za-z]+)Possessed\d*$/i;
const _RX_H20 = /SpiritOfThe([A-Za-z]+)Touched\d*$/i;
const _RX_H21 =
  /(map_(?:item_drop_quantity|item_drop_rarity|pack_size|number_of_magic_and_rare_packs|number_of_magic_packs|number_of_rare_packs|map_item_drop_chance|monster_potency)_\+%[a-z0-9_]*)\s*[:=]\s*(-?\d+)/i;

export const ISLAND_RUMOURS = Object.freeze([
  Object.freeze({
    category: 'Rumors',
    name: 'Fallen Stars',
    mapType: 'Moor',
    mods: 'Runestones',
    rating: 'S+',
    scoreBonus: 180,
    tone: 'gold',
    aliases: Object.freeze(['fallen stars', 'fallen stars...']),
  }),
  Object.freeze({
    category: 'Rumors',
    name: 'Cold as ice',
    mapType: 'Frigid Bluffs',
    mods: 'Old Expedition',
    rating: 'A+',
    scoreBonus: 140,
    tone: 'violet',
    aliases: Object.freeze(['cold as ice', 'cold as ice...']),
  }),
  Object.freeze({
    category: 'Rumors',
    name: "Nothin' to drink",
    mapType: 'Stagnant Basin',
    mods: 'Oil',
    rating: 'A',
    scoreBonus: 110,
    tone: 'emerald',
    aliases: Object.freeze(['nothing to drink', "nothin' to drink", "nothin' to drink..."]),
  }),
  Object.freeze({
    category: 'Rumors',
    name: 'Endless cliffs',
    mapType: 'Craggy Peninsula',
    mods: 'Rarity / Rogue Exiles',
    rating: 'A',
    scoreBonus: 110,
    tone: 'emerald',
    aliases: Object.freeze(['endless cliffs', 'endless cliffs...']),
  }),
  Object.freeze({
    category: 'Rumors',
    name: 'Sulphite!',
    mapType: 'Scorched Cay',
    mods: 'Increased Rarity',
    rating: 'A',
    scoreBonus: 105,
    tone: 'emerald',
    aliases: Object.freeze(['sulphite!', 'sulphite']),
  }),
  Object.freeze({
    category: 'Rumors',
    name: 'Unknown ruins',
    mapType: 'Exhumed Ruins',
    mods: 'Precursor Leylines',
    rating: 'B',
    scoreBonus: 70,
    tone: 'cyan',
    aliases: Object.freeze(['unknown ruins', 'unknown ruins...']),
  }),
  Object.freeze({
    category: 'Rumors',
    name: "Somethin' fishy",
    mapType: 'Bleached Shoals',
    mods: 'Gold',
    rating: 'B',
    scoreBonus: 65,
    tone: 'cyan',
    aliases: Object.freeze(['something fishy', "somethin' fishy", "somethin' fishy..."]),
  }),
  Object.freeze({
    category: 'Rumors',
    name: 'Warm but risky',
    mapType: 'Lush Island',
    mods: 'Exp / Beyond / Hoards',
    rating: 'B',
    scoreBonus: 65,
    tone: 'cyan',
    aliases: Object.freeze(["it's warm", 'warm but risky', 'warm but risky...']),
  }),
  Object.freeze({
    category: 'Rumors',
    name: 'Bleak and awful',
    mapType: 'Barren Atoll',
    mods: 'Strongbox',
    rating: 'B',
    scoreBonus: 60,
    tone: 'cyan',
    aliases: Object.freeze(['bleak and awful', 'bleak and awful...']),
  }),
  Object.freeze({
    category: 'Rumors',
    name: "It's dry at least",
    mapType: 'Sloughed Gully',
    mods: 'Monster Effectiveness',
    rating: 'D',
    scoreBonus: 10,
    tone: 'crimson',
    aliases: Object.freeze(["it's dry at least", "it's dry at least..."]),
  }),
  Object.freeze({
    category: 'Rumors',
    name: 'Wild roaming free',
    mapType: 'Grazed Prairie',
    mods: 'Azmeri Spirits',
    rating: 'D',
    scoreBonus: 15,
    tone: 'crimson',
    aliases: Object.freeze(['wild,roaming free', 'wild roaming free', 'wild roaming free...']),
  }),
  Object.freeze({
    category: 'Unique Maps',
    name: 'Reflective waters',
    mapType: 'Lake of Kalandra',
    mods: 'Ring Bases',
    rating: 'A',
    scoreBonus: 120,
    tone: 'emerald',
    aliases: Object.freeze(['reflective waters', 'reflective waters...', 'lake of kalandra']),
  }),
  Object.freeze({
    category: 'Unique Maps',
    name: 'All that glitters',
    mapType: 'Castaway',
    mods: 'Gold',
    rating: 'A',
    scoreBonus: 110,
    tone: 'emerald',
    aliases: Object.freeze(['all that glitters', 'all that glitters...', 'castaway']),
  }),
  Object.freeze({
    category: 'Unique Maps',
    name: 'Almost paradise',
    mapType: 'Untainted Paradise',
    mods: 'Experience',
    rating: 'C',
    scoreBonus: 35,
    tone: 'muted',
    aliases: Object.freeze(['almost paradise', 'almost paradise...', 'untainted paradise']),
  }),
  Object.freeze({
    category: 'Unique Maps',
    name: 'A good fellow',
    mapType: 'Moment of Zen',
    mods: 'Nameless Seer',
    rating: 'C',
    scoreBonus: 40,
    tone: 'muted',
    aliases: Object.freeze(['a good fellow', 'a good fellow...', 'moment of zen']),
  }),
  Object.freeze({
    category: 'Bosses',
    name: 'Origin of the fall',
    mapType: 'Obscure Island',
    mods: 'Olroth Boss',
    rating: 'A',
    scoreBonus: 125,
    tone: 'emerald',
    aliases: Object.freeze(['origin of the fall', 'origin of the fall...', 'obscure island']),
  }),
  Object.freeze({
    category: 'Bosses',
    name: 'Stardrinker',
    mapType: 'Secluded Temple',
    mods: 'Utred Boss',
    rating: 'A',
    scoreBonus: 120,
    tone: 'emerald',
    aliases: Object.freeze(['stardrinker', 'stardrinker...', 'secluded temple']),
  }),
  Object.freeze({
    category: 'Bosses',
    name: 'Last To Fall',
    mapType: 'Mournful Cliffside',
    mods: 'Vorana Boss',
    rating: 'B',
    scoreBonus: 80,
    tone: 'cyan',
    aliases: Object.freeze(['the last to fall', 'the last to fall...', 'last to fall', 'last to fall...']),
  }),
  Object.freeze({
    category: 'Bosses',
    name: 'End of the circle',
    mapType: 'Sprawling Jungle',
    mods: 'Medved Boss',
    rating: 'B',
    scoreBonus: 80,
    tone: 'cyan',
    aliases: Object.freeze(['end of the circle', 'end of the circle...', 'sprawling jungle']),
  }),
  Object.freeze({
    category: 'Sagas',
    name: 'Aldurs',
    mapType: 'Expedition Saga',
    mods: 'Buffs Expeditions (Gamble)',
    rating: 'S+',
    scoreBonus: 165,
    tone: 'gold',
    aliases: Object.freeze(['aldurs', 'aldurs...']),
  }),
  Object.freeze({
    category: 'Sagas',
    name: 'Olroth',
    mapType: 'Obscure Island',
    mods: 'Boss Saga Node',
    rating: 'A',
    scoreBonus: 125,
    tone: 'emerald',
    aliases: Object.freeze(['olroth', 'olroth...']),
  }),
  Object.freeze({
    category: 'Sagas',
    name: 'Uhtred',
    mapType: 'Secluded Temple',
    mods: 'Boss Saga Node',
    rating: 'B+',
    scoreBonus: 95,
    tone: 'cyan',
    aliases: Object.freeze(['uhtred', 'uhtred...', 'utred', 'utred...', 'expeditionsubarea_uhtredboss']),
  }),
  Object.freeze({
    category: 'Sagas',
    name: 'Medved',
    mapType: 'Strange Jungle',
    mods: 'Boss Saga Node',
    rating: 'B+',
    scoreBonus: 95,
    tone: 'cyan',
    aliases: Object.freeze(['medved', 'medved...']),
  }),
  Object.freeze({
    category: 'Sagas',
    name: 'Vorana',
    mapType: 'Mournful Cliffside',
    mods: 'Boss Saga Node',
    rating: 'B+',
    scoreBonus: 95,
    tone: 'cyan',
    aliases: Object.freeze(['vorana', 'vorana...']),
  }),
]);

let _rumourTokenMap = null;

function normRumourToken(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(_RX_H0, '')
    .replace(_RX_H1, ' ');
}

function ensureRumourMap() {
  if (_rumourTokenMap) return;
  _rumourTokenMap = Object.create(null);
  for (let i = 0; i < ISLAND_RUMOURS.length; i++) {
    const def = ISLAND_RUMOURS[i];
    const keys = [def.name, def.mapType, ...def.aliases];
    for (let k = 0; k < keys.length; k++) {
      const tok = normRumourToken(keys[k]);
      if (tok && !_rumourTokenMap[tok]) _rumourTokenMap[tok] = def;
    }
  }
}

function matchesWordBoundaryToken(haystack, needle) {
  if (!needle) return false;
  let pos = haystack.indexOf(needle);
  while (pos >= 0) {
    const before = pos > 0 ? haystack.charAt(pos - 1) : '';
    const after = pos + needle.length < haystack.length ? haystack.charAt(pos + needle.length) : '';
    const bOk = !before || !_RX_H2.test(before);
    const aOk = !after || !_RX_H2.test(after);
    if (bOk && aOk) return true;
    pos = haystack.indexOf(needle, pos + 1);
  }
  return false;
}

export function lookupIslandRumour(text) {
  if (!text) return null;
  ensureRumourMap();
  const tok = normRumourToken(text);
  if (!tok) return null;
  if (_rumourTokenMap[tok]) return _rumourTokenMap[tok];
  for (let i = 0; i < ISLAND_RUMOURS.length; i++) {
    const def = ISLAND_RUMOURS[i];
    const nameTok = normRumourToken(def.name);
    if (nameTok && (nameTok.length < 6 ? matchesWordBoundaryToken(tok, nameTok) : tok.indexOf(nameTok) !== -1)) {
      return def;
    }
    if (def.mapType && def.mapType !== 'Expedition Saga') {
      const mtTok = normRumourToken(def.mapType);
      if (mtTok && (mtTok.length < 6 ? matchesWordBoundaryToken(tok, mtTok) : tok.indexOf(mtTok) !== -1)) {
        return def;
      }
    }
    if (Array.isArray(def.aliases)) {
      for (let a = 0; a < def.aliases.length; a++) {
        const aTok = normRumourToken(def.aliases[a]);
        if (aTok && (aTok.length < 6 ? matchesWordBoundaryToken(tok, aTok) : tok.indexOf(aTok) !== -1)) {
          return def;
        }
      }
    }
  }
  return null;
}

export const TABLET_TYPES = Object.freeze([
  'Irradiated Tablet',
  'Breach Tablet',
  'Delirium Tablet',
  'Abyss Tablet',
  'Ritual Tablet',
  'Overseer Tablet',
  'Temple Tablet',
  'Expedition Tablet',
]);

export const TABLET_BONUS_CATALOG = Object.freeze([
  Object.freeze({ id: 'TowerDroppedItemQuantityIncrease', label: '+Item Quantity', tier: 'S', weight: 98 }),
  Object.freeze({ id: 'TowerDroppedItemRarityIncrease', label: '+Item Rarity', tier: 'S', weight: 95 }),
  Object.freeze({ id: 'TowerRarePackIncrease', label: '+Rare Monsters', tier: 'S', weight: 92 }),
  Object.freeze({ id: 'TowerPackSizeIncrease', label: '+Pack Size', tier: 'S', weight: 90 }),
  Object.freeze({ id: 'TowerRareMonsterSurpassing', label: 'Surpassing Rare Mod', tier: 'S', weight: 96 }),
  Object.freeze({ id: 'TowerMapDroppedMapsIncrease', label: '+Waystone Qty', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerMonsterEffectiveness', label: '+Monster Effectiveness', tier: 'A', weight: 80 }),
  Object.freeze({ id: 'TowerMonsterRarityIncrease', label: '+Monster Rarity', tier: 'A', weight: 80 }),
  Object.freeze({ id: 'TowerExperienceGainIncrease', label: '+XP Gain', tier: 'A', weight: 75 }),
  Object.freeze({ id: 'TowerMagicPackIncrease', label: '+Magic Monsters', tier: 'B', weight: 65 }),
  Object.freeze({ id: 'TowerDroppedGoldIncrease', label: '+Gold Found', tier: 'B', weight: 60 }),
  Object.freeze({ id: 'TowerAdditionalStrongbox', label: '+1 Strongbox', tier: 'A', weight: 78 }),
  Object.freeze({ id: 'TowerAdditionalStrongboxChance', label: '+Strongbox Chance', tier: 'B', weight: 64 }),
  Object.freeze({ id: 'TowerAdditionalExile', label: '+1 Rogue Exile', tier: 'A', weight: 78 }),
  Object.freeze({ id: 'TowerAdditionalExileChance', label: '+Rogue Exile Chance', tier: 'B', weight: 64 }),
  Object.freeze({ id: 'TowerAdditionalAzmeriWisp', label: '+1 Azmeri Spirit', tier: 'A', weight: 76 }),
  Object.freeze({ id: 'TowerAdditionalSpiritChance', label: '+Azmeri Spirit Chance', tier: 'B', weight: 66 }),
  Object.freeze({ id: 'TowerAdditionalEssence', label: '+1 Essence', tier: 'A', weight: 74 }),
  Object.freeze({ id: 'TowerAdditionalEssenceChance', label: '+Essence Chance', tier: 'B', weight: 62 }),
  Object.freeze({ id: 'TowerAdditionalShrine', label: '+1 Shrine', tier: 'B', weight: 62 }),
  Object.freeze({ id: 'TowerAdditionalShrineChance', label: '+Shrine Chance', tier: 'B', weight: 56 }),
  Object.freeze({ id: 'TowerAdditionalStoneCircle', label: '+1 Summoning Circle', tier: 'B', weight: 66 }),
  Object.freeze({ id: 'TowerStoneCircleChance', label: '+Summoning Circle Chance', tier: 'B', weight: 58 }),
  Object.freeze({ id: 'TowerRareChestCount', label: '+Rare Chests', tier: 'B', weight: 58 }),
  Object.freeze({ id: 'TowerMapAdditionalModifier', label: '+1 Map Modifier', tier: 'A', weight: 84 }),
  Object.freeze({
    id: 'TowerMapAdditionalUniqueMonsterModifier',
    label: '+Unique Boss Modifier',
    tier: 'A',
    weight: 80,
  }),
  Object.freeze({ id: 'TowerRareAdditionalModChance', label: '+Rare Additional Mod Chance', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerMapBossRarity', label: '+Map Boss Rarity', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerMapBossQuantity', label: '+Map Boss Quantity', tier: 'S', weight: 92 }),
  Object.freeze({ id: 'TowerMapBossExperience', label: '+Map Boss XP', tier: 'B', weight: 64 }),
  Object.freeze({ id: 'TowerMapBossWaystoneChance', label: '+Boss Waystone Drop Chance', tier: 'A', weight: 80 }),
  Object.freeze({ id: 'TowerMapBossAdditionalSpirit', label: '+Boss Azmeri Spirit', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerMapBossAdditionalEssence', label: '+Boss Essence', tier: 'A', weight: 76 }),
  Object.freeze({ id: 'TowerMapBossAdditionalStrongbox', label: '+Boss Strongbox', tier: 'A', weight: 78 }),
  Object.freeze({ id: 'TowerMapBossAdditionalShrine', label: '+Boss Shrine', tier: 'B', weight: 62 }),
  Object.freeze({ id: 'TowerIncursionPackSize', label: '+Incursion Pack Size', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerIncursionExtraPacks', label: '+Incursion Extra Packs', tier: 'A', weight: 80 }),
  Object.freeze({
    id: 'TowerIncursionExtraPacksChance',
    label: '+Incursion Extra Packs Chance',
    tier: 'B',
    weight: 66,
  }),
  Object.freeze({
    id: 'TowerIncursionSecondaryEncounters',
    label: '+Incursion Secondary Encounters',
    tier: 'A',
    weight: 78,
  }),
  Object.freeze({ id: 'TowerIncursionTokenChance', label: '+Incursion Token Chance', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerIncursionBossChance', label: '+Incursion Boss Chance', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerIncursionRareChestChance', label: '+Incursion Rare Chest Chance', tier: 'B', weight: 68 }),
  Object.freeze({ id: 'TowerAdditionalBreach', label: '+Breach Encounters', tier: 'S', weight: 92 }),
  Object.freeze({ id: 'TowerBreachSplinterIncrease', label: '+Breach Splinters', tier: 'S', weight: 90 }),
  Object.freeze({ id: 'TowerBreachHivebloodQuantity', label: '+Breach Hiveblood Qty', tier: 'S', weight: 92 }),
  Object.freeze({ id: 'TowerBreachWombgiftQuantity', label: '+Breach Wombgift Qty', tier: 'S', weight: 90 }),
  Object.freeze({ id: 'TowerBreachWombgiftLevelChance', label: '+Breach Wombgift Level', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerBreachBossChance', label: '+Breach Boss Chance', tier: 'A', weight: 86 }),
  Object.freeze({ id: 'TowerBreachAdditionalRares', label: '+Breach Rare Monsters', tier: 'A', weight: 86 }),
  Object.freeze({ id: 'TowerBreachRareMonsterPotency', label: '+Breach Rare Potency', tier: 'A', weight: 80 }),
  Object.freeze({ id: 'TowerBreachMonsterQuantity', label: '+Breach Monster Qty', tier: 'S', weight: 90 }),
  Object.freeze({ id: 'TowerDeliriumSplinterIncrease', label: '+Simulacrum Splinters', tier: 'S', weight: 90 }),
  Object.freeze({
    id: 'TowerDeliriumMonsterSplinterIncrease',
    label: '+Delirium Monster Splinters',
    tier: 'S',
    weight: 90,
  }),
  Object.freeze({ id: 'TowerDeliriumFogDissipationDelayNew', label: '+Delirium Fog Delay', tier: 'A', weight: 76 }),
  Object.freeze({ id: 'TowerDeliriumFogPersistence', label: '+Delirium Fog Persistence', tier: 'A', weight: 76 }),
  Object.freeze({ id: 'TowerDeliriumDifficultyIncrease', label: '+Delirium Difficulty', tier: 'A', weight: 78 }),
  Object.freeze({ id: 'TowerDeliriumPackSizeIncrease', label: '+Delirium Pack Size', tier: 'S', weight: 88 }),
  Object.freeze({ id: 'TowerDeliriumDoodadsIncrease', label: '+Delirium Mirrors/Doodads', tier: 'B', weight: 66 }),
  Object.freeze({ id: 'TowerDeliriumRareMonsterPause', label: 'Delirium Rare Fog Pause', tier: 'A', weight: 74 }),
  Object.freeze({ id: 'TowerDeliriumBossChance', label: '+Delirium Boss Chance', tier: 'A', weight: 86 }),
  Object.freeze({ id: 'TowerDeliriumAdditionalShardsChance', label: '+Delirium Extra Shards', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerRitualTributeIncrease', label: '+Ritual Tribute', tier: 'S', weight: 90 }),
  Object.freeze({ id: 'TowerRitualRerollCost', label: 'Reduced Ritual Reroll Cost', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerRitualRerollCostIncrease', label: 'Ritual Reroll Cost Mod', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerRitualDeferCostIncrease', label: 'Reduced Ritual Defer Cost', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerRitualDeferSpeed', label: '+Ritual Defer Reappear Speed', tier: 'A', weight: 78 }),
  Object.freeze({ id: 'TowerRitualAdditionalReroll', label: '+1 Ritual Reroll', tier: 'S', weight: 92 }),
  Object.freeze({ id: 'TowerRitualChanceForNoCost', label: 'Free Ritual Reroll Chance', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerRitualRareMonsters', label: '+Ritual Rare Monsters', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerRitualMagicMonsters', label: '+Ritual Magic Monsters', tier: 'B', weight: 66 }),
  Object.freeze({ id: 'TowerRitualOmenChance', label: '+Ritual Omen Chance', tier: 'S', weight: 94 }),
  Object.freeze({ id: 'TowerAbyssMonsterIncrease', label: '+Abyss Monsters', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerAbyssRareMonsterIncrease', label: '+Abyss Rare Monsters', tier: 'S', weight: 90 }),
  Object.freeze({ id: 'TowerAbyssEffectivenessPerChasm', label: '+Abyss Effectiveness/Chasm', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerAbyssDepthsChance', label: '+Abyssal Depths Chance', tier: 'S', weight: 90 }),
  Object.freeze({ id: 'TowerAbyssAdditionalChance', label: '+Additional Abyss Chance', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerAbyssIncreasedRewards', label: '+Abyss Rewards', tier: 'S', weight: 92 }),
  Object.freeze({ id: 'TowerAbyss4AdditionalChance', label: '+Extra Abyss Pits Chance', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerAbyssExtraModifiers', label: '+Abyss Extra Modifiers', tier: 'A', weight: 80 }),
  Object.freeze({ id: 'TowerAbyssExtraTickets', label: '+Abyss Extra Tickets', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerAbyssEnhancedMonstersPerChasm', label: '+Abyss Enhanced Monsters', tier: 'A', weight: 78 }),
  Object.freeze({ id: 'TowerExpeditionArtifactIncrease', label: '+Expedition Artifacts', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerExpeditionLogbookIncrease', label: '+Logbook Drop Chance', tier: 'S', weight: 92 }),
  Object.freeze({ id: 'TowerExpeditionExplosionRadius', label: '+Expedition Blast Radius', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerExpeditionRunicMonsters', label: '+Expedition Runic Monsters', tier: 'S', weight: 90 }),
  Object.freeze({ id: 'TowerExpeditionIncreasedVerisium', label: '+Expedition Verisium', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerExpeditionUnearthedRares', label: '+Expedition Unearthed Rares', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerExpeditionAdditionalSentinels', label: '+Expedition Sentinels', tier: 'B', weight: 68 }),
  Object.freeze({
    id: 'TowerExpeditionIncreasedMonsterRarity',
    label: '+Expedition Monster Rarity',
    tier: 'A',
    weight: 82,
  }),
  Object.freeze({ id: 'TowerExpeditionFrozenBosses', label: '+Expedition Frozen Bosses', tier: 'A', weight: 84 }),
  Object.freeze({
    id: 'TowerExpeditionBuriedStrongboxes',
    label: '+Expedition Buried Strongboxes',
    tier: 'A',
    weight: 80,
  }),
  Object.freeze({ id: 'TowerExpeditionVaalRemnants', label: '+Expedition Vaal Remnants', tier: 'A', weight: 80 }),
  Object.freeze({
    id: 'TowerExpeditionChanceForVerisiumRemnant',
    label: '+Verisium Remnant Chance',
    tier: 'A',
    weight: 82,
  }),
  Object.freeze({ id: 'TowerExpeditionChanceForTwinnedElites', label: '+Twinned Runic Elites', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerExpedition2RunicModPassoverChance', label: '+Runic Mod Passover', tier: 'A', weight: 78 }),
  Object.freeze({ id: 'TowerExpeditionRelicModEffect', label: '+Expedition Remnant Effect', tier: 'A', weight: 82 }),
  Object.freeze({ id: 'TowerExpeditionRareMonsters', label: '+Expedition Rare Monsters', tier: 'A', weight: 84 }),
  Object.freeze({ id: 'TowerExpeditionRelicIncrease', label: '+Expedition Remnants', tier: 'A', weight: 78 }),
  Object.freeze({ id: 'TowerExpeditionExplosionPlacement', label: '+Expedition Blast Range', tier: 'B', weight: 68 }),
  Object.freeze({ id: 'TowerReducedPackSize', label: 'Reduced Pack Size (Negative)', tier: 'F', weight: -40 }),
]);

export const UNIQUE_TABLET_CATALOG = Object.freeze([
  Object.freeze({
    name: 'Clear Skies',
    tabletType: 'Delirium Tablet',
    summary: 'Endless Delirium Fog + scaled Deliriousness',
  }),
  Object.freeze({
    name: 'Cruel Hegemony',
    tabletType: 'Overseer Tablet',
    summary: 'Map Bosses have +1 additional Modifier',
  }),
  Object.freeze({
    name: 'Freedom of Faith',
    tabletType: 'Ritual Tablet',
    summary: 'Double Ritual Rerolls with higher Tribute cost',
  }),
  Object.freeze({
    name: 'Mastered Domain',
    tabletType: 'Irradiated Tablet',
    summary: 'Map also counts as Water/Mountain/Grass/Forest/Swamp/Desert',
  }),
  Object.freeze({
    name: 'Season of the Hunt',
    tabletType: 'Overseer Tablet',
    summary: 'Map Bosses are Hunted by Azmeri Spirits',
  }),
  Object.freeze({
    name: 'The Grand Project',
    tabletType: 'Irradiated Tablet',
    summary: 'Tower completion unlocks all nearby Maps without connection',
  }),
  Object.freeze({
    name: 'Unforeseen Consequences',
    tabletType: 'Abyss Tablet',
    summary: 'Map overrun by Abyssal pits + final quantity multiplier',
  }),
  Object.freeze({
    name: 'Visions of Paradise',
    tabletType: 'Irradiated Tablet',
    summary: 'Completing non-Irradiated Map adds Irradiation instead',
  }),
  Object.freeze({
    name: 'Wraeclast Besieged',
    tabletType: 'Breach Tablet',
    summary: 'Extra Breach Hive waves, density, +120s collapse, rare spawns',
  }),
]);

export function lookupUniqueTablet(name) {
  const clean = String(name || '')
    .trim()
    .toLowerCase();
  if (!clean) return null;
  for (let i = 0; i < UNIQUE_TABLET_CATALOG.length; i++) {
    const u = UNIQUE_TABLET_CATALOG[i];
    if (u.name.toLowerCase() === clean || clean.includes(u.name.toLowerCase())) return u;
  }
  return null;
}

let _tabletBonusByLow = null;
let _tabletCatalogLongestFirst = [];

function ensureTabletCatalog() {
  if (_tabletBonusByLow) return;
  _tabletBonusByLow = Object.create(null);
  const items = [];
  for (let i = 0; i < TABLET_BONUS_CATALOG.length; i++) {
    const b = TABLET_BONUS_CATALOG[i];
    const idLow = b.id.toLowerCase();
    _tabletBonusByLow[idLow] = b;
    items.push({ idLow, entry: b });
  }
  items.sort((a, b) => b.idLow.length - a.idLow.length);
  _tabletCatalogLongestFirst = items;
}

export function classifyTabletType(item) {
  const hay =
    `${item?.metadata || ''} ${item?.itemPath || ''} ${item?.baseName || ''} ${item?.name || ''}`.toLowerCase();
  if (hay.includes('breach')) return 'Breach Tablet';
  if (hay.includes('delirium')) return 'Delirium Tablet';
  if (hay.includes('abyss')) return 'Abyss Tablet';
  if (hay.includes('ritual')) return 'Ritual Tablet';
  if (hay.includes('expedition')) return 'Expedition Tablet';
  if (hay.includes('incursion') || hay.includes('temple')) return 'Temple Tablet';
  if (hay.includes('mapboss') || hay.includes('overseer') || hay.includes('boss')) return 'Overseer Tablet';
  if (hay.includes('toweraugment') || hay.includes('precursor') || hay.includes('irradiated')) {
    return 'Irradiated Tablet';
  }
  return '';
}

const isFiniteNumField = (v) =>
  v !== null && v !== undefined && v !== '' && typeof v !== 'boolean' && Number.isFinite(Number(v));

export function evaluateTabletItem(item, modList = [], minUses = 0) {
  ensureTabletCatalog();
  const tabletType = classifyTabletType(item);
  const usesLeft = isFiniteNumField(item?.usesLeft)
    ? Number(item.usesLeft)
    : isFiniteNumField(item?.charges)
      ? Number(item.charges)
      : -1;
  const matched = [];
  const seen = new Set();
  const safeMods = Array.isArray(modList) ? modList : [];

  for (let i = 0; i < safeMods.length; i++) {
    const entry = safeMods[i];
    const raw =
      typeof entry === 'string'
        ? entry.trim()
        : `${entry?.name || ''} ${entry?.id || ''} ${entry?.displayName || ''} ${entry?.text || ''}`.trim();
    if (!raw) continue;
    const low = raw.toLowerCase();
    let hit = _tabletBonusByLow[low] || null;
    if (!hit) {
      for (let j = 0; j < _tabletCatalogLongestFirst.length; j++) {
        const catItem = _tabletCatalogLongestFirst[j];
        if (low.indexOf(catItem.idLow) !== -1) {
          hit = catItem.entry;
          break;
        }
      }
    }
    if (!hit) {
      if (low.includes('quantity of items')) hit = _tabletBonusByLow.towerdroppeditemquantityincrease;
      else if (low.includes('rarity of items')) hit = _tabletBonusByLow.towerdroppeditemrarityincrease;
      else if (low.includes('number of rare monsters') || low.includes('rare monsters')) {
        hit = _tabletBonusByLow.towerrarepackincrease;
      } else if (low.includes('increased pack size')) hit = _tabletBonusByLow.towerpacksizeincrease;
      else if (low.includes('reduced pack size')) hit = _tabletBonusByLow.towerreducedpacksize;
      else if (low.includes('surpassing')) hit = _tabletBonusByLow.towerraremonstersurpassing;
      else if (low.includes('quantity of waystones')) hit = _tabletBonusByLow.towermapdroppedmapsincrease;
      else if (low.includes('experience gain')) hit = _tabletBonusByLow.towerexperiencegainincrease;
      else if (low.includes('gold found')) hit = _tabletBonusByLow.towerdroppedgoldincrease;
      else if (low.includes('strongbox')) hit = _tabletBonusByLow.toweradditionalstrongbox;
      else if (low.includes('rogue exile')) hit = _tabletBonusByLow.toweradditionalexile;
      else if (low.includes('azmeri spirit')) hit = _tabletBonusByLow.toweradditionalazmeriwisp;
      else if (low.includes('essence')) hit = _tabletBonusByLow.toweradditionalessence;
      else if (low.includes('additional breach') || low.includes('extra breach')) {
        hit = _tabletBonusByLow.toweradditionalbreach;
      } else if (low.includes('breach splinter')) hit = _tabletBonusByLow.towerbreachsplinterincrease;
      else if (low.includes('simulacrum splinter')) hit = _tabletBonusByLow.towerdeliriumsplinterincrease;
      else if (low.includes('logbook')) hit = _tabletBonusByLow.towerexpeditionlogbookincrease;
      else if (low.includes('expedition artifact')) hit = _tabletBonusByLow.towerexpeditionartifactincrease;
      else if (low.includes('reroll') && low.includes('ritual')) hit = _tabletBonusByLow.towerritualrerollcost;
      else if (low.includes('tribute')) hit = _tabletBonusByLow.towerritualtributeincrease;
      else if (low.includes('rare chest')) hit = _tabletBonusByLow.towerrarechestcount;
    }
    if (hit && !seen.has(hit.id)) {
      seen.add(hit.id);
      matched.push(hit);
    }
  }

  let score = 0;
  for (let i = 0; i < matched.length; i++) score += matched[i].weight;
  if (usesLeft > 0) score += Math.min(30, usesLeft * 3);
  const meetsUses = minUses <= 0 || usesLeft < 0 || usesLeft >= minUses;
  const grade = !meetsUses
    ? 'LOW USES'
    : score >= 175
      ? 'S-TIER'
      : score >= 100
        ? 'A-TIER'
        : score >= 60
          ? 'B-TIER'
          : 'BASIC';

  return {
    tabletType,
    usesLeft,
    meetsUses,
    matchedBonuses: matched,
    score,
    grade,
  };
}

export const MONSTER_AFFIX_TIERS = Object.freeze({
  MINOR: 0,
  NOTABLE: 1,
  DEADLY: 2,
});

const CURATED_MONSTER_AFFIXES = Object.freeze({
  monstervolatile1: Object.freeze({ name: 'Volatile (Explodes)', tier: 2 }),
  monstervolatileplants: Object.freeze({ name: 'Volatile Plants', tier: 2 }),
  monsterdamagereflection1: Object.freeze({ name: 'Reflects Damage', tier: 2 }),
  monsteralliescannotdie1: Object.freeze({ name: 'Allies Cannot Die', tier: 2 }),
  monsteralliescannottakedamagepulseowner: Object.freeze({ name: 'Invuln Aura Pulse', tier: 2 }),
  retaliationgodmodeghostdurationms: Object.freeze({ name: 'Post-Death Invuln Ghost', tier: 2 }),
  damageremovedfrompackminionsbeforelifeores: Object.freeze({ name: 'Damage Split to Pack', tier: 1 }),
  ignorecannotbedamagedbyenemies: Object.freeze({ name: 'Ignores Immunity', tier: 2 }),
  monsterdetonatedead: Object.freeze({ name: 'Detonate Dead', tier: 2 }),
  monsterproximaltangibility: Object.freeze({ name: 'Proximal Tangibility', tier: 2 }),
  monsterlightningmirages: Object.freeze({ name: 'Lightning Mirages', tier: 2 }),
  monstermanasiphon1: Object.freeze({ name: 'Mana Siphoner', tier: 2 }),
  monstermanasiphoner: Object.freeze({ name: 'Mana Siphoner', tier: 2 }),
  monstercorruptedblood: Object.freeze({ name: 'Corrupted Blood', tier: 2 }),
  monstercannotbestunned1: Object.freeze({ name: 'Cannot Be Stunned', tier: 1 }),
  monsterphysicaldamageaura1: Object.freeze({ name: 'Phys Damage Aura', tier: 1 }),
  monstercolddamageaura1: Object.freeze({ name: 'Cold Damage Aura', tier: 1 }),
  monsterfiredamageaura1: Object.freeze({ name: 'Fire Damage Aura', tier: 1 }),
  monsterlightningdamageaura1: Object.freeze({ name: 'Lightning Aura', tier: 1 }),
  monstercriticalstrikes1: Object.freeze({ name: 'Extra Crits', tier: 1 }),
  monstertemporalbubble: Object.freeze({ name: 'Temporal Bubble', tier: 1 }),
  monsterperiodicinvulnerability: Object.freeze({ name: 'Periodic Invuln', tier: 1 }),
  monsterhasted: Object.freeze({ name: 'Hasted', tier: 1 }),
  monsterextrafast1: Object.freeze({ name: 'Extra Fast', tier: 0 }),
  monsterextralife1: Object.freeze({ name: 'Extra Life', tier: 0 }),
  monsterenergyshieldaura1: Object.freeze({ name: 'ES Aura', tier: 0 }),
  monsterreducedareaofeffect1: Object.freeze({ name: 'Reduced Player AoE', tier: 0 }),
});

export function prettifyMonsterAffix(modId) {
  const raw = String(modId || '').trim();
  if (!raw) return '';
  const stripped = raw.startsWith('Monster') ? raw.slice(7) : raw;
  const spaced = stripped
    .replace(_RX_H3, ' ')
    .replace(_RX_H4, '$1 $2')
    .replace(_RX_H5, '$1 $2')
    .replace(_RX_H6, '')
    .trim();
  if (!spaced) return raw;
  return spaced.replace(_RX_H7, (c) => c.toUpperCase());
}

export function classifyMonsterAffix(modId) {
  const raw = String(modId || '').trim();
  if (!raw) return null;
  const low = raw.toLowerCase().replace(_RX_H8, '');
  if (Object.prototype.hasOwnProperty.call(CURATED_MONSTER_AFFIXES, low)) {
    return CURATED_MONSTER_AFFIXES[low];
  }

  if (
    low.includes('volatile') ||
    low.includes('detonatedead') ||
    low.includes('alliescannotdie') ||
    low.includes('alliescannottakedamage') ||
    low.includes('godmodeghost') ||
    low.includes('reflect')
  ) {
    return { name: prettifyMonsterAffix(raw), tier: MONSTER_AFFIX_TIERS.DEADLY };
  }
  if (
    low.includes('manasiphon') ||
    low.includes('lightningmirage') ||
    low.includes('proximaltang') ||
    low.includes('corruptedblood')
  ) {
    return { name: prettifyMonsterAffix(raw), tier: MONSTER_AFFIX_TIERS.DEADLY };
  }
  if (
    low.includes('damageaura') ||
    low.includes('temporalbubble') ||
    low.includes('hasted') ||
    low.includes('criticalstrike') ||
    low.includes('invuln') ||
    low.includes('cannotbestunned') ||
    low.includes('shroudwalker') ||
    low.includes('soulstealer') ||
    low.includes('siphoner')
  ) {
    return { name: prettifyMonsterAffix(raw), tier: MONSTER_AFFIX_TIERS.NOTABLE };
  }
  return { name: prettifyMonsterAffix(raw), tier: MONSTER_AFFIX_TIERS.MINOR };
}

export function selectMonsterThreatBadges(modIds, opts = {}) {
  if (!Array.isArray(modIds) || modIds.length === 0) return [];
  const minTier = Number.isFinite(Number(opts.minTier)) ? Number(opts.minTier) : MONSTER_AFFIX_TIERS.NOTABLE;
  const maxLines = Math.max(1, Number(opts.maxLines) || 3);
  const picked = [];
  const seen = new Set();
  for (let i = 0; i < modIds.length; i++) {
    const info = classifyMonsterAffix(modIds[i]);
    if (!info || info.tier < minTier || seen.has(info.name)) continue;
    seen.add(info.name);
    picked.push(info);
  }
  picked.sort((a, b) => (b.tier !== a.tier ? b.tier - a.tier : a.name.localeCompare(b.name)));
  return picked.slice(0, maxLines);
}

export const BOSS_ENCOUNTERS = Object.freeze([
  Object.freeze({
    key: 'arbiter_of_ash',
    label: 'The Arbiter of Ash',
    matchMetadata: 'DemonClawBoss',
    matchMetadataAliases: Object.freeze(['DemonClawBoss', 'ArbiterOfAsh']),
    zoneCodes: Object.freeze(['MapUberBoss_Monolith', 'MapUberBoss_BurningMonolith', 'MapUberBoss_Arbiter']),
    tier: 'PINNACLE',
    damageMix: Object.freeze({ phys: 0.2, fire: 0.7, cold: 0.0, lightning: 0.0, chaos: 0.1 }),
    oneShots: Object.freeze([
      'Volcanic Slam - sidestep red cone before impact',
      'Meteor Call - sprint into safe shadow circle immediately',
      'Corridor Flame Beams - dodge perpendicular across lanes',
    ]),
    overcap: Object.freeze({ fire: 90, cold: 75, lightning: 75, chaos: 30 }),
    flaskNotes: 'Max Fire Res + Ignite Charm; Phase 2 arena rings force constant clockwise movement.',
    phases: Object.freeze([
      Object.freeze({ cue: '55% HP', note: 'Meteor barrage frequency doubles + Phase 2 transition' }),
      Object.freeze({ cue: '25% HP', note: 'Rotating flame beams + burning floor rings' }),
    ]),
  }),
  Object.freeze({
    key: 'xesht',
    label: 'Xesht, We That Are One',
    matchMetadata: 'ItThatReturned',
    matchMetadataAliases: Object.freeze(['ItThatReturned', 'BreachOverseerBoss', 'AtlasBosses/BreachBoss']),
    zoneCodes: Object.freeze(['MapUberBoss_Breach', 'ChayulaLeague', 'ChayulaLeague_TowerBoss']),
    tier: 'PINNACLE',
    damageMix: Object.freeze({ phys: 0.4, fire: 0.0, cold: 0.2, lightning: 0.0, chaos: 0.4 }),
    oneShots: Object.freeze([
      'Hand-of-Xesht Slam - exit gap between fingers immediately',
      'Chaos Rift Detonation - leave marked circle before blast',
      'Grab Sweep - dash behind Xesht on arm windup',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 80, lightning: 75, chaos: 85 }),
    flaskNotes: 'High Chaos + Phys hit profile; cap Chaos Res and keep movement skill ready.',
    phases: Object.freeze([
      Object.freeze({ cue: '60% HP', note: 'Summons Esh/Tul + overlapping Breach arm slams' }),
      Object.freeze({ cue: '30% HP', note: 'Arena shrinks - kite tightly around center' }),
    ]),
  }),
  Object.freeze({
    key: 'kosis',
    label: 'Kosis, the Revelation',
    matchMetadata: 'DeliriumDemonBossFinal',
    matchMetadataAliases: Object.freeze(['DeliriumDemonBossFinal', 'DeliriumDemonBossFinalWild', 'Kosis']),
    zoneCodes: Object.freeze(['Delirium_Act1Town', 'Delirium_Act3Town']),
    tier: 'PINNACLE',
    damageMix: Object.freeze({ phys: 0.3, fire: 0.0, cold: 0.5, lightning: 0.0, chaos: 0.2 }),
    oneShots: Object.freeze([
      'Frost Cone & Black Orbs - dodge perpendicular to frost trail',
      'Leap Slam Detonation - never stand in black void spheres',
      'Energy Shield Jump - burst ES quickly before arena fills',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 90, lightning: 75, chaos: 40 }),
    flaskNotes: 'Freeze Charm mandatory; Cold overcap prevents shatter spikes.',
    phases: Object.freeze([
      Object.freeze({ cue: '50% HP', note: 'Void orb chains accelerate across arena' }),
      Object.freeze({ cue: '25% HP', note: 'Frequent blink-slams + dense Delirium hazards' }),
    ]),
  }),
  Object.freeze({
    key: 'omniphobia',
    label: 'Omniphobia, Fear Manifest',
    matchMetadata: 'DeliriumDemonBossPhysical',
    matchMetadataAliases: Object.freeze(['DeliriumDemonBossPhysical', 'DeliriumDemonBossPhysicalWild', 'Omniphobia']),
    zoneCodes: Object.freeze(['Delirium_Act1Town', 'Delirium_Act3Town']),
    tier: 'PINNACLE',
    damageMix: Object.freeze({ phys: 0.65, fire: 0.0, cold: 0.15, lightning: 0.0, chaos: 0.2 }),
    oneShots: Object.freeze([
      'Leap Slam Shockwave - sidestep impact cone immediately',
      'Bone-Spear Volley - strafe perpendicular across spread',
      'Enrage Lunge Cleave - stay behind shoulders during lunge',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 75, lightning: 75, chaos: 45 }),
    flaskNotes: 'Heavy Physical + Bleed hits; keep Armour/Evasion and Stun mitigation active.',
    phases: Object.freeze([Object.freeze({ cue: '50% HP', note: 'Faster lunge chains and denser spear volleys' })]),
  }),
  Object.freeze({
    key: 'olroth',
    label: 'Olroth, Origin of the Fall',
    matchMetadata: 'LeagueExpeditionNew/Olroth/Olroth',
    matchMetadataAliases: Object.freeze(['LeagueExpeditionNew/Olroth', 'Olroth/Olroth', 'ExpeditionBoss']),
    zoneCodes: Object.freeze(['ExpeditionLeagueBoss', 'ExpeditionSubArea_OlrothBoss', 'ExpeditionSubArea_Olroth']),
    tier: 'PINNACLE',
    damageMix: Object.freeze({ phys: 0.55, fire: 0.0, cold: 0.35, lightning: 0.1, chaos: 0.0 }),
    oneShots: Object.freeze([
      'Runic Sword Beam - sidestep perpendicular on sword raise',
      'Consecrated Slam - wide circular blast around impact',
      'Aegis Totem Phase - break tether/totems before DPSing',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 85, lightning: 75, chaos: 20 }),
    flaskNotes: 'Heavy Physical + Cold hits; Armour/Evasion + Freeze Charm shine.',
    phases: Object.freeze([
      Object.freeze({ cue: '50% HP', note: 'Runic ward regeneration + sweeping sword beam barrages' }),
    ]),
  }),
  Object.freeze({
    key: 'azmadi',
    label: 'Azmadi, the Faridun Prince',
    matchMetadata: 'FaridunOlroth',
    matchMetadataAliases: Object.freeze(['FaridunOlroth_', 'FaridunOlroth', 'Azmadi']),
    zoneCodes: Object.freeze(['P2_7', 'MapCavernCity', 'G_Int2_Boss', 'Interlude_Faridun']),
    tier: 'INTERLUDE',
    damageMix: Object.freeze({ phys: 0.55, fire: 0.1, cold: 0.1, lightning: 0.25, chaos: 0.0 }),
    oneShots: Object.freeze([
      'Many-Sided Strike (Omnislash) - dodge perpendicular to clone dash lines',
      'Clone Split & Repeat Throw - track real prince and avoid crossfire blades',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 75, lightning: 80, chaos: 20 }),
    flaskNotes: 'High Physical + Lightning burst; time dodge rolls for 60% Omnislash.',
    phases: Object.freeze([
      Object.freeze({ cue: '75% HP', note: "Zarokh's Gift: Empower + Clone Split + Repeat Throw" }),
      Object.freeze({ cue: '60% HP', note: 'Omnislash (ManySidedStrike) unlocked' }),
    ]),
  }),
  Object.freeze({
    key: 'king_in_the_mists',
    label: 'The King in the Mists',
    matchMetadata: 'VoodooKingBoss',
    matchMetadataAliases: Object.freeze(['VoodooKingBoss2', 'VoodooKingBoss3', 'VoodooKingBoss', 'RitualBoss']),
    zoneCodes: Object.freeze(['RitualLeagueBoss', 'MapUberBoss_Ritual']),
    tier: 'PINNACLE',
    damageMix: Object.freeze({ phys: 0.25, fire: 0.0, cold: 0.15, lightning: 0.0, chaos: 0.6 }),
    oneShots: Object.freeze([
      'Red Ritual Swirl (Move!) vs Purple Swirl (Stand Still!)',
      'Maze Phase - follow the bright wisp trail to the exit altar',
      'Blood Tornadoes - drag away from arena center',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 75, lightning: 75, chaos: 75 }),
    flaskNotes: 'Heavy Chaos + Bleed; watch Red=Move / Purple=Stop curse debuffs.',
    phases: Object.freeze([
      Object.freeze({ cue: '25% HP', note: 'Darkwood Maze escape -> Treant / empowered Chaos form' }),
    ]),
  }),
  Object.freeze({
    key: 'trialmaster',
    label: 'The Trialmaster (Chaos)',
    matchMetadata: 'TheTrialmaster',
    matchMetadataAliases: Object.freeze(['TheTrialmaster', 'TrialMaster', 'UltimatumBoss']),
    zoneCodes: Object.freeze(['G3_10', 'ChaosTrial_Boss', 'UltimatumBoss']),
    tier: 'PINNACLE',
    damageMix: Object.freeze({ phys: 0.45, fire: 0.2, cold: 0.0, lightning: 0.15, chaos: 0.2 }),
    oneShots: Object.freeze([
      '7 Ruin Stacks = Instant Trial Loss (never facetank Ruin hits!)',
      'Time-Stop Arena - dodge immediately when freeze releases',
      'Tether Slam - break line before tether completes',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 75, lightning: 75, chaos: 60 }),
    flaskNotes: 'Watch Ruin counter (Chicken auto-exits at configured Ruin threshold).',
    phases: Object.freeze([Object.freeze({ cue: '50% HP', note: 'Time-freeze combos + accelerating Ruin hazards' })]),
  }),
  Object.freeze({
    key: 'zarokh',
    label: 'Zarokh, the Temporal (Sekhema)',
    matchMetadata: 'SilentSpiresApparition',
    matchMetadataAliases: Object.freeze(['SilentSpiresApparition', 'ApparitionBoss', 'SanctumBoss']),
    zoneCodes: Object.freeze(['Sanctum_4', 'Sanctum_4_Boss', 'Sanctum_Boss_4']),
    tier: 'PINNACLE',
    damageMix: Object.freeze({ phys: 0.3, fire: 0.0, cold: 0.35, lightning: 0.35, chaos: 0.0 }),
    oneShots: Object.freeze([
      'Hourglass Time-Freeze Collect - grab ALL hourglasses or instant wipe!',
      'Spinning Lightning/Frost Lasers - rotate smoothly in outer ring',
      'Honour Drain - every hit costs Honour; prioritize clean dodges',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 85, lightning: 85, chaos: 0 }),
    flaskNotes: 'Movement speed + Blink/Roll cooldown critical for Hourglass phase.',
    phases: Object.freeze([
      Object.freeze({ cue: '60% HP', note: 'First Temporal Trap / Hourglass collection phase' }),
      Object.freeze({ cue: '50% HP', note: 'Beam phase transition + accelerating beam spins' }),
      Object.freeze({ cue: '30% HP', note: 'Second Hourglass minigame + lethal beam overdrive' }),
    ]),
  }),
  Object.freeze({
    key: 'count_geonor',
    label: 'Count Geonor, the Putrid Wolf',
    matchMetadata: 'BaronBossCorruptedWolfForm',
    matchMetadataAliases: Object.freeze(['BaronBossCorruptedWolfForm', 'BaronBossHumanForm', 'BaronBoss']),
    zoneCodes: Object.freeze(['G1_15', 'MapIronCitadel', 'MapUberBoss_IronCitadel']),
    tier: 'CITADEL',
    damageMix: Object.freeze({ phys: 0.35, fire: 0.0, cold: 0.55, lightning: 0.0, chaos: 0.1 }),
    oneShots: Object.freeze([
      'Wolf Fog Phase - stay inside 45g safe center and dodge 191g rim dash lanes',
      'Epic Thrust + GigaStab - sidestep unrollable thrust & freezing beam immediately',
      'Phase 3 Moonbeams - keep moving out of sequential red/frost moonbeam strikes',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 85, lightning: 75, chaos: 20 }),
    flaskNotes: 'Cold Res + Freeze Charm essential for Iron Citadel / Ogham Manor Phase 2-3.',
    phases: Object.freeze([
      Object.freeze({ cue: '33% Human', note: 'Transforms into Putrid Wolf with Icicle Stabs & Frost Breath' }),
      Object.freeze({ cue: '50% Wolf', note: 'Wolf Fog arena + rim clone dashes + Moonbeam volleys' }),
    ]),
  }),
  Object.freeze({
    key: 'jamanra',
    label: 'Jamanra, the Abomination',
    matchMetadata: 'PerennialKing',
    matchMetadataAliases: Object.freeze(['PerennialKing', 'Jamanra']),
    zoneCodes: Object.freeze(['G2_12_2', 'G2_12', 'G2_3', 'MapCopperCitadel', 'MapUberBoss_CopperCitadel']),
    tier: 'CITADEL',
    damageMix: Object.freeze({ phys: 0.35, fire: 0.0, cold: 0.0, lightning: 0.65, chaos: 0.0 }),
    oneShots: Object.freeze([
      'Sword Slam -> Cascade Donut - walk out of 28g disk then step INSIDE 20g safe eye',
      'Stance 2 Big Beam - sidestep 200g lightning beam before contact & clear tail',
      'Paired Beacon Lightning Bolts - walk off both 24g settled beacon circles (unrollable)',
    ]),
    overcap: Object.freeze({ fire: 75, cold: 75, lightning: 85, chaos: 0 }),
    flaskNotes: 'Cap Lightning Res + Shock/Stun Charm for Copper Citadel / Dreadnought Vanguard.',
    phases: Object.freeze([
      Object.freeze({ cue: '50% HP', note: 'Obsidian Shards + Stance 2 Big Beam + Sandstorm' }),
      Object.freeze({ cue: '25% HP', note: 'Obsidian Turbine + paired lightning beacons + 70g Sword Slam donut' }),
    ]),
  }),
  Object.freeze({
    key: 'doryani',
    label: 'Doryani, Royal Thaumaturge',
    matchMetadata: 'Doryani',
    matchMetadataAliases: Object.freeze(['Doryani', 'DoryaniPast']),
    zoneCodes: Object.freeze(['G3_17', 'MapStoneCitadel', 'MapUberBoss_StoneCitadel']),
    tier: 'CITADEL',
    damageMix: Object.freeze({ phys: 0.25, fire: 0.25, cold: 0.25, lightning: 0.25, chaos: 0.0 }),
    oneShots: Object.freeze([
      'Triumph Mech Sweeping Beams - rotate smoothly around chassis during beam spin',
      'Elemental Slam Pillars - sidestep delayed fire/cold/lightning ground circles',
      'Detonate Mech Core - disengage immediately on core overload windup',
    ]),
    overcap: Object.freeze({ fire: 80, cold: 80, lightning: 80, chaos: 20 }),
    flaskNotes: 'Balanced elemental resistances + Freeze/Shock mitigation for Stone Citadel.',
    phases: Object.freeze([
      Object.freeze({ cue: 'Phase 2', note: 'Boards Vaal Triumph mech with tri-elemental beams & slams' }),
    ]),
  }),
]);

const MULTI_BOSS_ZONE_CODES = Object.freeze(new Set(['g3_10', 'sanctum_4', 'delirium_act1town', 'delirium_act3town']));

export function lookupBossEncounter({ areaId = '', metadata = '', name = '' } = {}) {
  const areaLow = String(areaId || '')
    .trim()
    .toLowerCase();
  const metaLow = String(metadata || '')
    .trim()
    .toLowerCase();
  const nameLow = String(name || '')
    .trim()
    .toLowerCase();

  if (metaLow) {
    for (let i = 0; i < BOSS_ENCOUNTERS.length; i++) {
      const b = BOSS_ENCOUNTERS[i];
      const aliases = Array.isArray(b.matchMetadataAliases) ? b.matchMetadataAliases : [b.matchMetadata];
      for (let m = 0; m < aliases.length; m++) {
        if (aliases[m] && metaLow.indexOf(aliases[m].toLowerCase()) !== -1) {
          return b;
        }
      }
    }
  }

  if (nameLow) {
    for (let i = 0; i < BOSS_ENCOUNTERS.length; i++) {
      const b = BOSS_ENCOUNTERS[i];
      const lblLow = b.label.toLowerCase();
      const keySpaced = b.key ? b.key.replace(_RX_H3, ' ') : '';
      if (
        (nameLow.length >= 6 && lblLow.includes(nameLow)) ||
        nameLow.includes(lblLow) ||
        (keySpaced && nameLow.includes(keySpaced))
      ) {
        return b;
      }
    }
  }

  if (areaLow) {
    if (metaLow && MULTI_BOSS_ZONE_CODES.has(areaLow)) {
      return null;
    }
    const isSafeHubSuffix = _RX_H9.test(areaLow);
    for (let i = 0; i < BOSS_ENCOUNTERS.length; i++) {
      const b = BOSS_ENCOUNTERS[i];
      for (let z = 0; z < b.zoneCodes.length; z++) {
        const codeLow = b.zoneCodes[z].toLowerCase();
        if (metaLow && MULTI_BOSS_ZONE_CODES.has(codeLow)) continue;
        if (codeLow === areaLow || (!isSafeHubSuffix && areaLow.indexOf(codeLow) !== -1)) {
          return b;
        }
      }
    }
  }
  return null;
}

export function parseRuneshapeRowText(raw) {
  const s = String(raw || '').trim();
  if (!s) return { count: 0, name: '' };
  const m = _RX_H10.exec(s);
  if (m) {
    const count = Math.max(1, Number(m[1]) || 1);
    return { count, name: m[2].trim() };
  }
  return { count: 1, name: s };
}

export function classifyRuneshapeValueTier(totalExalt, allTotals = [], mode = 'relative', absThresholds = {}) {
  if (!Number.isFinite(totalExalt) || totalExalt <= 0) return 'unknown';
  if (mode === 'absolute') {
    const jackpot = Number(absThresholds.jackpotEx) || 80;
    const high = Number(absThresholds.highEx) || 20;
    const mid = Number(absThresholds.midEx) || 5;
    if (totalExalt >= jackpot) return 'jackpot';
    if (totalExalt >= high) return 'high';
    if (totalExalt >= mid) return 'mid';
    return 'low';
  }
  const priced = [];
  for (let i = 0; i < allTotals.length; i++) {
    if (Number.isFinite(allTotals[i]) && allTotals[i] > 0) priced.push(allTotals[i]);
  }
  if (priced.length === 0) return 'mid';
  priced.sort((a, b) => a - b);
  const midIdx = Math.floor(priced.length / 2);
  const median = priced.length % 2 === 1 ? priced[midIdx] : (priced[midIdx - 1] + priced[midIdx]) * 0.5;
  const ratio = median > 0 ? totalExalt / median : 1;
  if (ratio >= 2.5 || totalExalt >= 80) return 'jackpot';
  if (ratio >= 1.35) return 'high';
  if (ratio >= 0.75) return 'mid';
  return 'low';
}

const WAYSTONE_MOD_KEY_RULES = Object.freeze([
  { key: 'minus_max_res', rx: /MaxRes|MaximumResists|maximum\s+resistances/i },
  { key: 'ele_pen', rx: /ElementalPenetration|Penetrate|penetrates.*resistance/i },
  { key: 'extra_fire', rx: /ExtraFire|DamageAsFire|extra\s+damage\s+as\s+fire/i },
  { key: 'extra_cold', rx: /ExtraCold|DamageAsCold|extra\s+damage\s+as\s+cold/i },
  { key: 'extra_lightning', rx: /ExtraLightning|DamageAsLightning|extra\s+damage\s+as\s+lightning/i },
  { key: 'extra_chaos', rx: /ExtraChaos|DamageAsChaos|extra\s+damage\s+as\s+chaos/i },
  {
    key: 'monster_crit',
    rx: /MonsterCrit|CriticalStrike|BaseSelfCriticalMultiplier|CriticalMultiplier|critical\s+strike/i,
  },
  { key: 'monster_speed', rx: /MonsterSpeed|MonsterFast|increased.*attack.*cast.*speed|action\s+speed/i },
  { key: 'monster_proj', rx: /AdditionalProjectiles|additional\s+projectile/i },
  { key: 'monster_life', rx: /MonsterLife|more\s+monster\s+life|more\s+life/i },
  { key: 'less_recovery', rx: /LessRecovery|RecoveryRate|less\s+recovery\s+rate/i },
  { key: 'no_regen', rx: /NoRegen|cannot\s+regenerate/i },
  { key: 'no_leech', rx: /NoLeech|CannotBeLeeched|cannot\s+be\s+leeched|no\s+life\s+or\s+mana/i },
  { key: 'burning_ground', rx: /BurningGround|GroundBurning|(?:burning|ignited)\s+ground/i },
  { key: 'ele_weakness', rx: /ElementalWeakness|elemental\s+weakness/i },
  { key: 'cannot_block', rx: /CannotBlock|LessBlock|cannot\s+be\s+blocked/i },
  { key: 'temp_chains', rx: /TemporalChains|temporal\s+chains/i },
  { key: 'shocked_ground', rx: /ShockedGround|GroundShocked|shocked\s+ground/i },
  { key: 'chilled_ground', rx: /ChilledGround|GroundChilled|chilled\s+ground/i },
  { key: 'monster_damage', rx: /MonsterDamage|increased\s+monster\s+damage/i },
]);

export const WAYSTONE_LETHAL_COMBOS = Object.freeze([
  Object.freeze({
    id: 'maxres_pen',
    keys: ['minus_max_res', 'ele_pen'],
    bonus: 40,
    label: '-Max Res + Ele Penetration (Oneshot Burst)',
  }),
  Object.freeze({
    id: 'maxres_fire',
    keys: ['minus_max_res', 'extra_fire'],
    bonus: 30,
    label: '-Max Res + Extra Fire Burst',
  }),
  Object.freeze({
    id: 'maxres_cold',
    keys: ['minus_max_res', 'extra_cold'],
    bonus: 30,
    label: '-Max Res + Extra Cold Burst',
  }),
  Object.freeze({
    id: 'maxres_light',
    keys: ['minus_max_res', 'extra_lightning'],
    bonus: 30,
    label: '-Max Res + Extra Lightning Burst',
  }),
  Object.freeze({
    id: 'maxres_chaos',
    keys: ['minus_max_res', 'extra_chaos'],
    bonus: 35,
    label: '-Max Res + Extra Chaos Burst',
  }),
  Object.freeze({
    id: 'maxres_speed',
    keys: ['minus_max_res', 'monster_speed'],
    bonus: 25,
    label: '-Max Res + Turbo Monsters',
  }),
  Object.freeze({
    id: 'sustain_lock',
    keys: ['no_leech', 'no_regen'],
    bonus: 40,
    label: 'No Leech + No Regen (Sustain Lockdown)',
  }),
  Object.freeze({
    id: 'recovery_lock',
    keys: ['less_recovery', 'no_regen'],
    bonus: 30,
    label: 'Less Recovery + No Regen',
  }),
  Object.freeze({
    id: 'recovery_burn',
    keys: ['less_recovery', 'burning_ground'],
    bonus: 25,
    label: 'Less Recovery + Burning Ground DoT',
  }),
  Object.freeze({
    id: 'eleweak_extra',
    keys: ['ele_weakness', 'extra_lightning'],
    bonus: 20,
    label: 'Ele Weakness + Extra Lightning',
  }),
  Object.freeze({
    id: 'crit_speed',
    keys: ['monster_crit', 'monster_speed'],
    bonus: 25,
    label: 'Monster Crit + Turbo Speed',
  }),
  Object.freeze({
    id: 'bullet_hell',
    keys: ['monster_life', 'monster_speed', 'monster_proj'],
    bonus: 25,
    label: 'Tanky Turbo Multi-Proj Bullet-Hell',
  }),
  Object.freeze({
    id: 'block_melt',
    keys: ['cannot_block', 'minus_max_res'],
    bonus: 30,
    label: 'No Block + -Max Res Meltdown',
  }),
  Object.freeze({
    id: 'pen_fire',
    keys: ['ele_pen', 'extra_fire'],
    bonus: 28,
    label: 'Ele Penetration + Extra Fire',
  }),
  Object.freeze({
    id: 'pen_cold',
    keys: ['ele_pen', 'extra_cold'],
    bonus: 28,
    label: 'Ele Penetration + Extra Cold',
  }),
  Object.freeze({
    id: 'pen_light',
    keys: ['ele_pen', 'extra_lightning'],
    bonus: 28,
    label: 'Ele Penetration + Extra Lightning',
  }),
  Object.freeze({
    id: 'crit_damage',
    keys: ['monster_crit', 'monster_damage'],
    bonus: 25,
    label: 'Monster Crit + Increased Damage',
  }),
  Object.freeze({
    id: 'temp_burning_ground',
    keys: ['temp_chains', 'burning_ground'],
    bonus: 22,
    label: 'Temporal Chains + Burning Ground',
  }),
  Object.freeze({
    id: 'shocked_ground_crit',
    keys: ['shocked_ground', 'monster_crit'],
    bonus: 26,
    label: 'Shocked Ground + Monster Crit',
  }),
]);

export const WAYSTONE_MOD_CATALOG = Object.freeze([
  Object.freeze({
    id: 'MapPlayerMaxResists',
    label: '-Max Elemental Resistances',
    category: 'lethal',
    riskWeight: 38,
    yieldBonus: 18,
    defaultAvoid: true,
  }),
  Object.freeze({
    id: 'MapMonsterElementalPenetration',
    label: 'Monsters Penetrate Ele Res',
    category: 'lethal',
    riskWeight: 36,
    yieldBonus: 18,
    defaultAvoid: true,
  }),
  Object.freeze({
    id: 'MapPlayerNoRegen',
    label: 'Players Cannot Regenerate',
    category: 'sustain',
    riskWeight: 42,
    yieldBonus: 20,
    defaultAvoid: true,
  }),
  Object.freeze({
    id: 'MapPlayerLessRecovery',
    label: 'Less Recovery Rate of Life & ES',
    category: 'sustain',
    riskWeight: 34,
    yieldBonus: 18,
    defaultAvoid: true,
  }),
  Object.freeze({
    id: 'MapMonsterCannotBeLeeched',
    label: 'Monsters Cannot Be Leeched From',
    category: 'sustain',
    riskWeight: 30,
    yieldBonus: 16,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterReflectPhysical',
    label: 'Reflect Physical Damage',
    category: 'lethal',
    riskWeight: 50,
    yieldBonus: 20,
    defaultAvoid: true,
  }),
  Object.freeze({
    id: 'MapMonsterReflectElemental',
    label: 'Reflect Elemental Damage',
    category: 'lethal',
    riskWeight: 50,
    yieldBonus: 20,
    defaultAvoid: true,
  }),
  Object.freeze({
    id: 'MapPlayerTemporalChains',
    label: 'Curse: Temporal Chains',
    category: 'curse',
    riskWeight: 26,
    yieldBonus: 14,
    defaultAvoid: true,
  }),
  Object.freeze({
    id: 'MapPlayerElementalWeakness',
    label: 'Curse: Elemental Weakness',
    category: 'curse',
    riskWeight: 22,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapPlayerEnfeeble',
    label: 'Curse: Enfeeble',
    category: 'curse',
    riskWeight: 18,
    yieldBonus: 12,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapPlayerVulnerability',
    label: 'Curse: Vulnerability',
    category: 'curse',
    riskWeight: 20,
    yieldBonus: 12,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterExtraFire',
    label: 'Gain Extra Fire Damage',
    category: 'damage',
    riskWeight: 20,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterExtraCold',
    label: 'Gain Extra Cold Damage',
    category: 'damage',
    riskWeight: 20,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterExtraLightning',
    label: 'Gain Extra Lightning Damage',
    category: 'damage',
    riskWeight: 22,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterExtraChaos',
    label: 'Gain Extra Chaos Damage',
    category: 'damage',
    riskWeight: 28,
    yieldBonus: 16,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterCrit',
    label: 'Increased Monster Crit Chance & Multi',
    category: 'damage',
    riskWeight: 24,
    yieldBonus: 16,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterSpeed',
    label: 'Increased Monster Action/Attack/Cast Speed',
    category: 'speed',
    riskWeight: 24,
    yieldBonus: 16,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterDamage',
    label: 'Increased Monster Damage',
    category: 'damage',
    riskWeight: 20,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterAdditionalProjectiles',
    label: 'Monsters Fire Additional Projectiles',
    category: 'damage',
    riskWeight: 22,
    yieldBonus: 16,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterChain',
    label: 'Monster Projectiles Chain',
    category: 'damage',
    riskWeight: 18,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterLife',
    label: 'More Monster Life',
    category: 'defense',
    riskWeight: 12,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterArmour',
    label: 'Monster Physical Damage Reduction',
    category: 'defense',
    riskWeight: 10,
    yieldBonus: 10,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterEleRes',
    label: 'Monster Elemental Resistances',
    category: 'defense',
    riskWeight: 12,
    yieldBonus: 12,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterAilmentThreshold',
    label: 'Increased Monster Ailment Threshold',
    category: 'defense',
    riskWeight: 10,
    yieldBonus: 10,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterStunThreshold',
    label: 'Increased Monster Stun Threshold',
    category: 'defense',
    riskWeight: 8,
    yieldBonus: 10,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapGroundBurning',
    label: 'Patches of Burning Ground',
    category: 'ground',
    riskWeight: 26,
    yieldBonus: 14,
    defaultAvoid: true,
  }),
  Object.freeze({
    id: 'MapGroundShocked',
    label: 'Patches of Shocked Ground',
    category: 'ground',
    riskWeight: 22,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapGroundChilled',
    label: 'Patches of Chilled Ground',
    category: 'ground',
    riskWeight: 16,
    yieldBonus: 12,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapPlayerLessCooldownRecovery',
    label: 'Less Cooldown Recovery Rate',
    category: 'utility',
    riskWeight: 20,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapPlayerLessArmour',
    label: 'Less Armour',
    category: 'defense',
    riskWeight: 16,
    yieldBonus: 12,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapPlayerLessEvasion',
    label: 'Less Evasion',
    category: 'defense',
    riskWeight: 16,
    yieldBonus: 12,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapPlayerLessBlock',
    label: 'Reduced Block Chance / Cannot Block',
    category: 'defense',
    riskWeight: 24,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterStealCharges',
    label: 'Monsters Steal Charges on Hit',
    category: 'utility',
    riskWeight: 22,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
  Object.freeze({
    id: 'MapMonsterArmourBreak',
    label: 'Monsters Break Armour / Overwhelm Phys',
    category: 'damage',
    riskWeight: 22,
    yieldBonus: 14,
    defaultAvoid: false,
  }),
]);

export const DEFAULT_AVOID_WAYSTONE_MODS = Object.freeze(
  WAYSTONE_MOD_CATALOG.filter((m) => m.defaultAvoid).map((m) => m.id)
);

export function computeWaystoneRevives(explicitModCount) {
  const n = Number.isFinite(Number(explicitModCount)) ? Math.max(0, Math.floor(Number(explicitModCount))) : 0;
  return Math.max(0, Math.min(5, 6 - n));
}

export function computeWaystoneYield(mods) {
  let iiq = 0;
  let iir = 0;
  let packSize = 0;
  let waystoneDrop = 0;
  let magicPacks = 0;
  let rarePacks = 0;
  let monsterPotency = 0;

  let usedInternal;
  const applyInternalStat = (statId, val) => {
    const s = String(statId || '');
    const v = Number(val) || 0;
    if (!s || v === 0) return;
    usedInternal = true;
    if (s.startsWith('map_item_drop_quantity_+%')) iiq += v;
    else if (s.startsWith('map_item_drop_rarity_+%')) iir += v;
    else if (s.startsWith('map_pack_size_+%')) packSize += v;
    else if (s.startsWith('map_number_of_magic_and_rare_packs_+%')) {
      magicPacks += v;
      rarePacks += v;
    } else if (s.startsWith('map_number_of_magic_packs_+%')) magicPacks += v;
    else if (s.startsWith('map_number_of_rare_packs_+%')) rarePacks += v;
    else if (s.startsWith('map_map_item_drop_chance_+%')) waystoneDrop += v;
    else if (s.startsWith('map_monster_potency_+%')) monsterPotency += v;
  };

  if (Array.isArray(mods)) {
    for (let i = 0; i < mods.length; i++) {
      const m = mods[i];
      if (!m) continue;
      usedInternal = false;
      if (typeof m === 'object') {
        if (m.statId || m.stat) {
          applyInternalStat(m.statId || m.stat, m.value ?? m.values?.[0]);
        }
        if (Array.isArray(m.stats)) {
          for (let j = 0; j < m.stats.length; j++) {
            const st = m.stats[j];
            if (st) applyInternalStat(st.id || st.stat || st.name, st.value ?? m.values?.[j]);
          }
        }
      }
      const txt =
        typeof m === 'string'
          ? m
          : `${String(m?.displayName || '')} ${String(m?.text || '')} ${String(m?.name || '')} ${String(m?.id || '')}`;
      if (!txt || usedInternal) continue;
      const mQty = txt.match(_RX_H11);
      if (mQty) iiq += Number(mQty[1]) || 0;
      const mRar = txt.match(_RX_H12);
      if (mRar) iir += Number(mRar[1]) || 0;
      const mPack = txt.match(_RX_H13);
      if (mPack) packSize += Number(mPack[1]) || 0;
      const mWs = txt.match(_RX_H14);
      if (mWs) waystoneDrop += Number(mWs[1]) || 0;
      const mMagic = txt.match(_RX_H15);
      if (mMagic) magicPacks += Number(mMagic[1]) || 0;
      const mRare = txt.match(_RX_H16);
      if (mRare) rarePacks += Number(mRare[1]) || 0;
      const mPot = txt.match(_RX_H17);
      if (mPot) monsterPotency += Number(mPot[1]) || 0;
      const mInternal = txt.match(_RX_H21);
      if (mInternal) applyInternalStat(mInternal[1], Number(mInternal[2]));
    }
  }
  const yieldScore = Math.round(
    iiq * 1.5 + iir * 0.4 + packSize * 1.8 + waystoneDrop * 0.15 + magicPacks * 0.35 + rarePacks * 0.75
  );
  return { iiq, iir, packSize, waystoneDrop, magicPacks, rarePacks, monsterPotency, yieldScore };
}

export function evaluateWaystoneLethalCombos(mods) {
  if (!Array.isArray(mods) || mods.length < 2) {
    return { combos: [], comboBonus: 0, hasLethalCombo: false };
  }
  const present = new Set();
  for (let i = 0; i < mods.length; i++) {
    const raw =
      typeof mods[i] === 'string'
        ? mods[i]
        : `${String(mods[i]?.name || '')} ${String(mods[i]?.displayName || '')} ${String(mods[i]?.text || '')}`;
    if (!raw.trim()) continue;
    for (let r = 0; r < WAYSTONE_MOD_KEY_RULES.length; r++) {
      if (WAYSTONE_MOD_KEY_RULES[r].rx.test(raw)) {
        present.add(WAYSTONE_MOD_KEY_RULES[r].key);
      }
    }
  }
  const combos = [];
  let comboBonus = 0;
  for (let i = 0; i < WAYSTONE_LETHAL_COMBOS.length; i++) {
    const c = WAYSTONE_LETHAL_COMBOS[i];
    let hit = true;
    for (let k = 0; k < c.keys.length; k++) {
      if (!present.has(c.keys[k])) {
        hit = false;
        break;
      }
    }
    if (hit) {
      combos.push(c);
      comboBonus += c.bonus;
    }
  }
  combos.sort((a, b) => b.bonus - a.bonus);
  return { combos, comboBonus, hasLethalCombo: comboBonus >= 30 };
}

export const AZMERI_SPIRIT_CATALOG = Object.freeze({
  fox: Object.freeze({ animal: 'Fox', focus: 'Rarity / Loot Jackpot', highValue: true }),
  hare: Object.freeze({ animal: 'Hare', focus: 'Currency / Quantity', highValue: true }),
  cat: Object.freeze({ animal: 'Cat', focus: 'Uniques / Crit', highValue: true }),
  stag: Object.freeze({ animal: 'Stag', focus: 'Shrines / Pack Size', highValue: true }),
  owl: Object.freeze({ animal: 'Owl', focus: 'Caster / Spirit Drops', highValue: false }),
  bear: Object.freeze({ animal: 'Bear', focus: 'Armour / Physical', highValue: false }),
  boar: Object.freeze({ animal: 'Boar', focus: 'Melee / Rage', highValue: false }),
  monkey: Object.freeze({ animal: 'Monkey', focus: 'Frenzy / Speed', highValue: false }),
  ox: Object.freeze({ animal: 'Ox', focus: 'Block / Endurance', highValue: false }),
  serpent: Object.freeze({ animal: 'Serpent', focus: 'Chaos / Ailments', highValue: false }),
  wolf: Object.freeze({ animal: 'Wolf', focus: 'Cold / Bleed', highValue: false }),
  primal: Object.freeze({ animal: 'Primal', focus: 'Azmeri Spirit', highValue: false }),
});

const WISP_ANIMALS_RX = /(Fox|Hare|Rabbit|Cat|Stag|Owl|Bear|Boar|Monkey|Ox|Serpent|Wolf|Primal)/i;
const WISP_TIER_RX = /(Sacred|Cunning|Spring|Wild|Wise|Great|Greater|Lesser|Royal)/i;

export function classifyAzmeriSpirit(pathStr, mods = [], buffs = []) {
  const p = String(pathStr || '');
  if (p.includes('PossesedDaemon') || p.includes('PossessedDaemon')) {
    return { kind: 'daemon_duplicate', isDaemonDuplicate: true, label: '', animal: '', tier: '', highValue: false };
  }

  let empowered = false;
  let powerStacks = 0;
  if (Array.isArray(buffs)) {
    for (let i = 0; i < buffs.length; i++) {
      const b = buffs[i];
      const nm = (typeof b === 'string' ? b : String(b?.name || b?.id || '')).toLowerCase();
      if (!nm) continue;
      if (nm.includes('spirit_boost_tracker_buff')) empowered = true;
      if (nm.includes('tormented_spirit_power')) {
        const ch = typeof b === 'object' ? Number(b?.charges || b?.stacks || 1) : 1;
        powerStacks += Number.isFinite(ch) && ch > 0 ? ch : 1;
      }
    }
  }

  const wispPrefixMatch = _RX_H18.exec(p);
  if (wispPrefixMatch) {
    const suffix = wispPrefixMatch[1] || p;
    const am = WISP_ANIMALS_RX.exec(suffix);
    const tm = WISP_TIER_RX.exec(suffix);
    const rawKey = am ? am[1].toLowerCase() : 'primal';
    const key = rawKey === 'rabbit' ? 'hare' : rawKey;
    const meta = AZMERI_SPIRIT_CATALOG[key] || AZMERI_SPIRIT_CATALOG.primal;
    const tier = tm ? tm[1].toUpperCase() : '';
    const isSacred = tier === 'SACRED';
    const highValue = meta.highValue || isSacred || empowered;
    const parts = [`WISP: ${meta.animal.toUpperCase()}`];
    if (tier) parts.push(`[${tier}]`);
    if (empowered) parts.push('(EMPOWERED)');
    return {
      kind: 'free_wisp',
      isDaemonDuplicate: false,
      animal: meta.animal,
      tier,
      focus: meta.focus,
      empowered,
      powerStacks,
      highValue,
      label: parts.join(' '),
    };
  }

  let modList = null;
  if (Array.isArray(mods)) {
    modList = mods;
  } else if (mods && typeof mods === 'object') {
    const modsObj = mods;
    const flat = [];
    const pushArr = (arr) => {
      if (!Array.isArray(arr)) return;
      for (let k = 0; k < arr.length; k++) flat.push(arr[k]);
    };
    pushArr(modsObj.explicitMods);
    pushArr(modsObj.implicitMods);
    pushArr(modsObj.enchantMods);
    if (flat.length > 0) modList = flat;
  }
  if (modList && modList.length > 0) {
    let possessedAnimal = '';
    let touchedAnimal = '';
    for (let i = 0; i < modList.length; i++) {
      const m = String(typeof modList[i] === 'string' ? modList[i] : modList[i]?.name || modList[i]?.id || '');
      const pm = _RX_H19.exec(m);
      if (pm) {
        possessedAnimal = pm[1];
        break;
      }
      const tm = _RX_H20.exec(m);
      if (tm && !touchedAnimal) touchedAnimal = tm[1];
    }
    if (possessedAnimal || touchedAnimal) {
      const isPoss = Boolean(possessedAnimal);
      const rawA = isPoss ? possessedAnimal : touchedAnimal;
      const rawKey = rawA.toLowerCase();
      const key = rawKey === 'rabbit' ? 'hare' : rawKey;
      const meta = Object.prototype.hasOwnProperty.call(AZMERI_SPIRIT_CATALOG, key)
        ? AZMERI_SPIRIT_CATALOG[key]
        : {
            animal: rawA,
            focus: 'Azmeri Spirit',
            highValue: false,
          };
      const stacksTxt = powerStacks > 0 ? ` x${powerStacks}` : '';
      return {
        kind: isPoss ? 'possessed' : 'touched',
        isDaemonDuplicate: false,
        animal: meta.animal,
        tier: '',
        focus: meta.focus,
        empowered,
        powerStacks,
        highValue: meta.highValue || powerStacks >= 2,
        label: `${isPoss ? 'POSSESSED' : 'TOUCHED'}: ${meta.animal.toUpperCase()}${stacksTxt}`,
      };
    }
  }

  return null;
}

export const LINEAGE_ANOMALY_MAPS = Object.freeze({
  MapVaalVault: Object.freeze({
    code: 'MapVaalVault',
    name: 'Sealed Vault',
    boss: 'Maztli / Ytzara',
    gems: Object.freeze(["Atalui's Bloodletting", "Paquate's Pact", "Xibaqua's Rending"]),
  }),
  MapDerelictMansion: Object.freeze({
    code: 'MapDerelictMansion',
    name: 'Derelict Mansion',
    boss: 'Varloch / Avelyne',
    gems: Object.freeze(["Ailith's Chimes", "Rigwald's Ferocity", "Einhar's Beastrite"]),
  }),
  MapCavernCity: Object.freeze({
    code: 'MapCavernCity',
    name: 'Sacred Reservoir',
    boss: 'Zahmir',
    gems: Object.freeze(["Varashta's Blessing", "Zarokh's Refrain", "Garukhan's Resolve", "Khatal's Rejuvenation"]),
  }),
  MapUberBoss_JadeCitadel: Object.freeze({
    code: 'MapUberBoss_JadeCitadel',
    name: 'The Jade Isles',
    boss: 'Manoki',
    gems: Object.freeze(["Rakiata's Flow", "Tawhoa's Tending", "Kaom's Madness", "Tasalio's Rhythm"]),
  }),
});

const LINEAGE_ANOMALY_BY_KEY = (() => {
  const map = new Map();
  const entries = Object.values(LINEAGE_ANOMALY_MAPS);
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    map.set(e.code.toLowerCase(), e);
    map.set(e.name.toLowerCase(), e);
  }
  return map;
})();

export function lookupLineageAnomalyMap(areaOrName) {
  if (!areaOrName) return null;
  if (typeof areaOrName === 'string') {
    const key = areaOrName.trim().toLowerCase();
    return key ? LINEAGE_ANOMALY_BY_KEY.get(key) || null : null;
  }
  if (typeof areaOrName !== 'object') return null;
  const candidates = [
    areaOrName.worldAreaId,
    areaOrName.areaId,
    areaOrName.areaName,
    areaOrName.shortName,
    areaOrName.fullName,
    areaOrName.name,
  ];
  for (let i = 0; i < candidates.length; i++) {
    const raw = candidates[i];
    if (!raw) continue;
    const hit = LINEAGE_ANOMALY_BY_KEY.get(String(raw).trim().toLowerCase());
    if (hit) return hit;
  }
  return null;
}

export const NOTABLE_MONSTER_BUFFS = Object.freeze({
  monster_enrage: Object.freeze({
    id: 'monster_enrage',
    label: 'Enraged',
    severity: 'deadly',
    tone: 'crimson',
    hint: 'Massive attack speed & damage surge',
  }),
  monster_berserk: Object.freeze({
    id: 'monster_berserk',
    label: 'Berserk',
    severity: 'deadly',
    tone: 'crimson',
    hint: 'High burst damage & move speed',
  }),
  damage_reflection: Object.freeze({
    id: 'damage_reflection',
    label: 'Reflect',
    severity: 'deadly',
    tone: 'crimson',
    hint: 'Damage reflection active on monster',
  }),
  temporal_bubble: Object.freeze({
    id: 'temporal_bubble',
    label: 'Temporal Bubble',
    severity: 'deadly',
    tone: 'crimson',
    hint: 'Action speed slow bubble + proxy shield',
  }),
  igniting_presence_aura: Object.freeze({
    id: 'igniting_presence_aura',
    label: 'Igniting Aura',
    severity: 'notable',
    tone: 'amber',
    hint: 'Nearby enemies ignite on hit',
  }),
  chilling_presence_aura: Object.freeze({
    id: 'chilling_presence_aura',
    label: 'Chilling Aura',
    severity: 'notable',
    tone: 'cyan',
    hint: 'Chills nearby players',
  }),
  shocking_presence_aura: Object.freeze({
    id: 'shocking_presence_aura',
    label: 'Shocking Aura',
    severity: 'notable',
    tone: 'amber',
    hint: 'Increases damage taken via Shock',
  }),
  physical_damage_aura: Object.freeze({
    id: 'physical_damage_aura',
    label: 'Phys Aura',
    severity: 'notable',
    tone: 'amber',
    hint: 'Substantial extra physical damage',
  }),
  energy_shield_regen: Object.freeze({
    id: 'energy_shield_regen',
    label: 'ES Regen',
    severity: 'notable',
    tone: 'cyan',
    hint: 'Rapid Energy Shield regeneration',
  }),
  unwavering_stance: Object.freeze({
    id: 'unwavering_stance',
    label: 'Unwavering',
    severity: 'notable',
    tone: 'gold',
    hint: 'Cannot be stunned',
  }),
  haste_aura: Object.freeze({
    id: 'haste_aura',
    label: 'Haste Aura',
    severity: 'notable',
    tone: 'amber',
    hint: 'Accelerated attack/cast/move speed',
  }),
  grace_aura: Object.freeze({
    id: 'grace_aura',
    label: 'Grace Aura',
    severity: 'minor',
    tone: 'info',
    hint: 'Increased monster evasion',
  }),
});

const MONSTER_BUFF_SEV_RANK = Object.freeze({ deadly: 3, notable: 2, minor: 1 });

export const POE2_MONSTER_AURA_BUFFS = Object.freeze({
  monster_mod_speed: Object.freeze({
    id: 'monster_mod_speed',
    label: 'Haste Aura',
    severity: 'notable',
    tone: 'amber',
    radiusGrid: 46.0,
    hint: 'Allied monster haste aura (+attack/cast/move speed, 46g)',
  }),
  monster_aura_physical_damage: Object.freeze({
    id: 'monster_aura_physical_damage',
    label: 'Phys Aura',
    severity: 'notable',
    tone: 'amber',
    radiusGrid: 46.0,
    hint: 'Allied monster physical damage aura (46g)',
  }),
  monster_aura_resists: Object.freeze({
    id: 'monster_aura_resists',
    label: 'Resists Aura',
    severity: 'minor',
    tone: 'info',
    radiusGrid: 46.0,
    hint: 'Allied monster elemental resistances aura (46g)',
  }),
  monster_aura_energy_shield: Object.freeze({
    id: 'monster_aura_energy_shield',
    label: 'ES Aura',
    severity: 'notable',
    tone: 'cyan',
    radiusGrid: 46.0,
    hint: 'Allied monster extra energy shield aura (46g)',
  }),
  archnemesis_time_bubble: Object.freeze({
    id: 'archnemesis_time_bubble',
    label: 'Temporal Bubble',
    severity: 'deadly',
    tone: 'crimson',
    radiusGrid: 29.4,
    hint: 'Action speed slow bubble + proxy shield (29.4g)',
  }),
  monster_aura_executioner: Object.freeze({
    id: 'monster_aura_executioner',
    label: 'No Recovery',
    severity: 'deadly',
    tone: 'crimson',
    radiusGrid: 38.6,
    hint: 'Prevents Life/ES recovery above 50% (38.6g)',
  }),
  monster_flask_drain_aura: Object.freeze({
    id: 'monster_flask_drain_aura',
    label: 'Flask Drain',
    severity: 'deadly',
    tone: 'crimson',
    radiusGrid: 33.1,
    hint: 'Drains flask charges & removes flask effects (33.1g)',
  }),
  generic_buff_aura: Object.freeze({
    id: 'generic_buff_aura',
    label: 'Hinder Aura',
    severity: 'notable',
    tone: 'amber',
    radiusGrid: 33.1,
    hint: 'Hinders nearby player movement speed (33.1g)',
  }),
});

export const GROUND_EFFECT_CATALOG = Object.freeze([
  Object.freeze({
    id: 'Consecration',
    rx: /consecrat/i,
    isDoT: false,
    isBenign: true,
    score: 0,
    rgb: Object.freeze([1.0, 1.0, 0.85]),
  }),
  Object.freeze({
    id: 'Smoke',
    rx: /\bsmoke\b|smoke_?cloud|smoke_?ground/i,
    isDoT: false,
    isBenign: true,
    score: 0,
    rgb: Object.freeze([0.65, 0.65, 0.7]),
  }),
  Object.freeze({
    id: 'Haste',
    rx: /^haste$|haste_?ground|ground_effects_v2[/\\]haste/i,
    isDoT: false,
    isBenign: true,
    score: 0,
    rgb: Object.freeze([0.75, 0.95, 0.85]),
  }),
  Object.freeze({
    id: 'Oasis',
    rx: /^oasis$|oasis_grdzone|djinn_water/i,
    isDoT: false,
    isBenign: true,
    score: 0,
    rgb: Object.freeze([0.55, 0.85, 1.0]),
  }),
  Object.freeze({
    id: 'FeatheredGround',
    rx: /feathered_?ground|sacred_?groundtrail/i,
    isDoT: false,
    isBenign: true,
    score: 0,
    rgb: Object.freeze([0.95, 0.9, 0.7]),
  }),
  Object.freeze({
    id: 'IgnitedGround',
    rx: /ignit\w*ground|burning\w*ground|fire_ground|heated/i,
    isDoT: true,
    isBenign: false,
    score: 10,
    rgb: Object.freeze([1.0, 0.45, 0.05]),
  }),
  Object.freeze({
    id: 'ScorchedGround',
    rx: /scorched(?:_?ground)?/i,
    isDoT: true,
    isBenign: false,
    score: 10,
    rgb: Object.freeze([1.0, 0.55, 0.1]),
  }),
  Object.freeze({
    id: 'SanctumFire',
    rx: /sanctum_?fire/i,
    isDoT: true,
    isBenign: false,
    score: 10,
    rgb: Object.freeze([1.0, 0.35, 0.08]),
  }),
  Object.freeze({
    id: 'CausticCloud',
    rx: /caustic|poison\w*ground|acid_ground/i,
    isDoT: true,
    isBenign: false,
    score: 10,
    rgb: Object.freeze([0.1, 0.85, 0.25]),
  }),
  Object.freeze({
    id: 'Desecration',
    rx: /desecrat/i,
    isDoT: true,
    isBenign: false,
    score: 10,
    rgb: Object.freeze([0.62, 0.12, 0.78]),
  }),
  Object.freeze({
    id: 'LightningVortex',
    rx: /lightning_?vortex|storm_?vortex/i,
    isDoT: true,
    isBenign: false,
    score: 10,
    rgb: Object.freeze([0.95, 0.92, 0.15]),
  }),
  Object.freeze({
    id: 'Vortex',
    rx: /\bvortex\b|cold_?vortex/i,
    isDoT: true,
    isBenign: false,
    score: 10,
    rgb: Object.freeze([0.15, 0.72, 1.0]),
  }),
  Object.freeze({
    id: 'Sulphite',
    rx: /sulphite/i,
    isDoT: true,
    isBenign: false,
    score: 10,
    rgb: Object.freeze([0.95, 0.85, 0.2]),
  }),
  Object.freeze({
    id: 'Spores',
    rx: /\bspores?\b|fungal_?ground/i,
    isDoT: true,
    isBenign: false,
    score: 9,
    rgb: Object.freeze([0.45, 0.85, 0.2]),
  }),
  Object.freeze({
    id: 'Blood',
    rx: /\bblood_?ground\b|bleeding_?ground|sanguine_?ground|living_?blood/i,
    isDoT: true,
    isBenign: false,
    score: 9,
    rgb: Object.freeze([0.85, 0.1, 0.15]),
  }),
  Object.freeze({
    id: 'Quicksand',
    rx: /quicksand/i,
    isDoT: true,
    isBenign: false,
    score: 9,
    rgb: Object.freeze([0.82, 0.68, 0.35]),
  }),
  Object.freeze({
    id: 'Sludge',
    rx: /sludge/i,
    isDoT: true,
    isBenign: false,
    score: 9,
    rgb: Object.freeze([0.45, 0.25, 0.55]),
  }),
  Object.freeze({
    id: 'Blizzard',
    rx: /blizzard/i,
    isDoT: false,
    isBenign: false,
    score: 5,
    rgb: Object.freeze([0.55, 0.85, 1.0]),
  }),
  Object.freeze({
    id: 'SpiderWeb',
    rx: /(?:bestiary)?spider_?web/i,
    isDoT: false,
    isBenign: false,
    score: 5,
    rgb: Object.freeze([0.75, 0.78, 0.8]),
  }),
  Object.freeze({
    id: 'ChilledGround',
    rx: /chill\w*ground|frosted/i,
    isDoT: false,
    isBenign: false,
    score: 5,
    rgb: Object.freeze([0.0, 0.75, 1.0]),
  }),
  Object.freeze({
    id: 'ShockedGround',
    rx: /shock\w*ground|electrocuting/i,
    isDoT: false,
    isBenign: false,
    score: 6,
    rgb: Object.freeze([1.0, 1.0, 0.1]),
  }),
  Object.freeze({
    id: 'Tar',
    rx: /\btar\b|tar(?:red)?_?ground/i,
    isDoT: false,
    isBenign: false,
    score: 5,
    rgb: Object.freeze([0.28, 0.25, 0.22]),
  }),
  Object.freeze({
    id: 'Oil',
    rx: /\boil\b|oil(?:ed|y)?_?ground/i,
    isDoT: false,
    isBenign: false,
    score: 5,
    rgb: Object.freeze([0.35, 0.3, 0.2]),
  }),
  Object.freeze({
    id: 'TemporalAnomaly',
    rx: /temporal_?anomaly/i,
    isDoT: false,
    isBenign: false,
    score: 6,
    rgb: Object.freeze([0.65, 0.55, 1.0]),
  }),
]);

export function classifyGroundEffect(nameOrPath) {
  if (!nameOrPath) return null;
  const s = String(nameOrPath);
  for (let i = 0; i < GROUND_EFFECT_CATALOG.length; i++) {
    if (GROUND_EFFECT_CATALOG[i].rx.test(s)) return GROUND_EFFECT_CATALOG[i];
  }
  return null;
}

export function classifyMonsterBuff(buffOrId) {
  if (!buffOrId) return null;
  if (typeof buffOrId === 'object' && buffOrId.buffType === 4) return null;
  const raw = typeof buffOrId === 'string' ? buffOrId : String(buffOrId.name || buffOrId.id || '');
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;
  const slashIdx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  const key = slashIdx >= 0 ? trimmed.slice(slashIdx + 1) : trimmed;
  if (Object.prototype.hasOwnProperty.call(NOTABLE_MONSTER_BUFFS, key)) {
    return NOTABLE_MONSTER_BUFFS[key];
  }
  if (Object.prototype.hasOwnProperty.call(POE2_MONSTER_AURA_BUFFS, key)) {
    return POE2_MONSTER_AURA_BUFFS[key];
  }
  return null;
}

export function getMonsterNotableBuffAlerts(entity, limit = 4) {
  const buffs = Array.isArray(entity?.buffs) ? entity.buffs : null;
  if (!buffs || buffs.length === 0) return [];
  const seen = new Set();
  const hits = [];
  for (let i = 0; i < buffs.length; i++) {
    const meta = classifyMonsterBuff(buffs[i]);
    if (!meta || seen.has(meta.id)) continue;
    seen.add(meta.id);
    hits.push(meta);
  }
  hits.sort((a, b) => (MONSTER_BUFF_SEV_RANK[b.severity] || 0) - (MONSTER_BUFF_SEV_RANK[a.severity] || 0));
  const cap = Math.max(1, Math.min(12, Number(limit) || 4));
  return hits.length > cap ? hits.slice(0, cap) : hits;
}

export default {
  ISLAND_RUMOURS,
  lookupIslandRumour,
  LINEAGE_ANOMALY_MAPS,
  lookupLineageAnomalyMap,
  TABLET_TYPES,
  TABLET_BONUS_CATALOG,
  UNIQUE_TABLET_CATALOG,
  lookupUniqueTablet,
  classifyTabletType,
  evaluateTabletItem,
  MONSTER_AFFIX_TIERS,
  prettifyMonsterAffix,
  classifyMonsterAffix,
  selectMonsterThreatBadges,
  NOTABLE_MONSTER_BUFFS,
  POE2_MONSTER_AURA_BUFFS,
  GROUND_EFFECT_CATALOG,
  classifyGroundEffect,
  classifyMonsterBuff,
  getMonsterNotableBuffAlerts,
  BOSS_ENCOUNTERS,
  lookupBossEncounter,
  parseRuneshapeRowText,
  classifyRuneshapeValueTier,
  WAYSTONE_LETHAL_COMBOS,
  WAYSTONE_MOD_CATALOG,
  DEFAULT_AVOID_WAYSTONE_MODS,
  computeWaystoneRevives,
  computeWaystoneYield,
  evaluateWaystoneLethalCombos,
  AZMERI_SPIRIT_CATALOG,
  classifyAzmeriSpirit,
};
