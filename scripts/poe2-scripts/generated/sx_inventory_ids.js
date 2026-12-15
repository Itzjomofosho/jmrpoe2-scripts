
export const GAMEDATA_BUILD = Object.freeze({"steamBuildId":"27379638","source":"gamedata","exporter":"gamebuild zz_gen_layout.go","schemaSha256":"08b221775114f355401eb5d7b706401dd987e8491212f5dd7a7270a4bc3a9cd5"});

export const SERVER_INVENTORY_IDS = Object.freeze({"MainInventory":1,"BodyArmour":2,"Weapon1":3,"Offhand1":4,"Helm":5,"Amulet":6,"Ring1":7,"Ring2":8,"Ring3":82,"Gloves":9,"Boots":10,"Belt":11,"FlaskBelt":12,"Cursor":13,"Weapon2":15,"Offhand2":16,"Weapon3":60,"Offhand3":61,"PassiveJewels":24,"SkillSlots":47,"DefaultAttackSkills":75,"AscendancySkills":76});

export const BENCH_INVENTORY_IDS = Object.freeze({"17":"Expedition2Crafting","18":"StrDexMasterCrafting","19":"DexMasterCrafting","20":"DexIntMasterCrafting","21":"IntMasterCrafting","22":"VerisiumCraftingInput","23":"VerisiumCraftingOutput","28":"DivinationCardTrade","29":"Darkshrine","30":"TalismanTrade","32":"BestiaryCrafting","33":"IncursionSacrifice","34":"Unveiling1","35":"ItemSynthesisInput","36":"ItemSynthesisOutput","37":"BlightCraftingInput","38":"BlightCraftingItem","39":"DONOTUSE5","40":"ExpeditionMapMission","41":"ExpeditionDeal1","42":"HarvestCraftingItem","43":"HeistContractMission","45":"HeistBlueprintMission","52":"DelveCraftingItem","55":"DONOTUSE6","62":"MobileSkillGemCrafting1","70":"ThreeToOneOutput","72":"ThreeToOneInput","79":"ExpeditionDeal2","80":"ExpeditionDeal3","83":"RecombinatorInput","84":"RecombinatorOutput","87":"CraftPredictionScratch","94":"TrialOfChaosBench","96":"ConquerorsBench"});
export const MAIN_INVENTORY_GRID = Object.freeze({"cols":12,"rows":5});
export const FLASK_INVENTORY_GRID = Object.freeze({"cols":8,"rows":2});

export function isBenchInventoryId(id) {
  return Object.prototype.hasOwnProperty.call(BENCH_INVENTORY_IDS, String(Number(id)));
}
