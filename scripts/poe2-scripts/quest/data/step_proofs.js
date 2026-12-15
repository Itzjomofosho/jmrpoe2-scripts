
export const STEP_PROOF_FLAGS = Object.freeze({
  a2_halani_gates_jamanra: Object.freeze([Object.freeze(['DesertSandstormSeen', 4562])]),
  a4_arastas_torvian: Object.freeze([Object.freeze(['G4_8bTwilightOrderBossKilled', 5208])]),
  a5_slums_ursea: Object.freeze([Object.freeze(['G5_2MidwifeBossKilled', 5809])]),
  a5_cisterns_vermin_lord: Object.freeze([Object.freeze(['CisternRatKingDefeated', 5404])]),
  a5_plaza_colossus: Object.freeze([Object.freeze(['G5_5FountainBossKilled', 5824])]),
  a5_pantheon_phanos: Object.freeze([Object.freeze(['G5_7FallenGodBossKilled', 6036])]),
  a5_estate_siro: Object.freeze([Object.freeze(['DominusEstateGemlingDefeated', 5409])]),
  a5_cradle_nine: Object.freeze([Object.freeze(['Act5CradleBossKilled', 5813])]),
  a5_procession_nero: Object.freeze([Object.freeze(['ProcessionBossDefeated', 5765])]),
  a5_terraces_magnus: Object.freeze([Object.freeze(['NobleTerracesBossDefeated', 5821])]),
  a5_harbour_to_hideaway: Object.freeze([Object.freeze(['TwilightOrderBossBruteKilled', 4453])]),
});

export const STEP_PROOF_ROWS = (() => {
  const out = {};
  for (const id of Object.keys(STEP_PROOF_FLAGS)) {
    out[id] = Object.freeze(
      STEP_PROOF_FLAGS[  (id)].map((p) => Number(p[1]))
    );
  }
  return Object.freeze(out);
})();
