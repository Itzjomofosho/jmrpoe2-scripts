export function flaskUpgradeRank(flask) {
  if (!flask) return -1;
  const tier = Math.max(0, Number(flask.tier) || 0);
  let r = tier * 4;
  if (!flask.costsOtherResource) r += 2;
  const rarity = Number(flask.rarity) || 0;
  if (rarity === 1 || rarity === 3) r += 1;
  return r;
}

export function pickFlaskUpgrade(equipped, candidates, charLevel) {
  if (!Array.isArray(candidates)) return null;
  const cur = equipped ? flaskUpgradeRank(equipped) : -1;
  let best = null;
  let bestRank = cur;
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (!c || c.costsOtherResource) continue;
    if (Number(c.reqLevel) > (Number(charLevel) || 0)) continue;
    if (equipped && c.kind && equipped.kind && c.kind !== equipped.kind) continue;
    const r = flaskUpgradeRank(c);
    if (r > bestRank) {
      best = c;
      bestRank = r;
    }
  }
  return best;
}

export function vendorGoldReserve(gold, level) {
  const g = Math.max(0, Number(gold) || 0);
  let reserve = Math.max(Math.floor(g * 0.2), 200);
  const lvl = Number(level) || 0;
  if (lvl > 0 && lvl <= 10) reserve = Math.min(reserve, lvl * 20);
  return reserve;
}

export const WISDOM_TARGET_STOCK = 5;

export function planVendorBuys({ gold = 0, level = 0, wisdomHeld = 0, waystonesHeld = -1, prices = {} } = {}) {
  const out = [];
  let budget = Math.max(0, gold - vendorGoldReserve(gold, level));
  const wp = Number(prices.wisdom) || 0;
  const need = Math.max(0, WISDOM_TARGET_STOCK - (Number(wisdomHeld) || 0));
  if (need > 0 && wp > 0) {
    const n = Math.min(need, Math.floor(budget / wp));
    if (n > 0) {
      out.push({ item: 'wisdom', count: n, cost: n * wp });
      budget -= n * wp;
    }
    if (n < need) return out;
  }
  const tp = Number(prices.waystoneT1) || 0;
  if (waystonesHeld === 0 && tp > 0 && budget >= tp) out.push({ item: 'waystone_t1', count: 1, cost: tp });
  return out;
}

export function planEmergencyDrop(bagItems, groundValue, fits) {
  const gv = Number(groundValue) || 0;
  if (gv < 10 || !Array.isArray(bagItems) || typeof fits !== 'function') return null;
  const cand = [];
  for (let i = 0; i < bagItems.length; i++) {
    const it = bagItems[i];
    if (!it || it.protected || it.isQuest) continue;
    const v = Math.max(Number(it.value) || 0, it.isUncutGem ? 50 : 0);
    if (v >= gv / 2) continue;
    cand.push({ id: it.id, v });
  }
  cand.sort((a, b) => a.v - b.v);
  for (let i = 0; i < cand.length; i++) {
    if (fits([cand[i].id])) return [cand[i].id];
  }
  let best = null;
  let bestV = Infinity;
  for (let i = 0; i < cand.length; i++) {
    for (let j = i + 1; j < cand.length; j++) {
      const v = cand[i].v + cand[j].v;
      if (v < bestV && v < gv / 2 && fits([cand[i].id, cand[j].id])) {
        best = [cand[i].id, cand[j].id];
        bestV = v;
      }
    }
  }
  return best;
}
