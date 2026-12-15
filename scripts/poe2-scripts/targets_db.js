import { POE2Cache, poe2 as cachedPoe2 } from './poe2_cache.js';
import { matchBossArenaTiles as matchBossArenaTilesCore } from './core/tgt_radar.js';

function isExplicitPoe2Handle(obj) {
  if (!obj || typeof obj !== 'object') return false;
  return (
    typeof obj.getTgtLocations === 'function' ||
    typeof obj.getAreaInfo === 'function' ||
    typeof obj.getLocalPlayer === 'function' ||
    typeof obj.getEntities === 'function' ||
    typeof obj.getTerrainInfo === 'function' ||
    typeof obj.sendPacket === 'function' ||
    typeof obj.getGameStateIndex === 'function'
  );
}

export function matchBossArenaTiles(poe2OrOpts, maybeOpts) {
  if (maybeOpts !== undefined || poe2OrOpts === null || isExplicitPoe2Handle(poe2OrOpts)) {
    if (!poe2OrOpts || typeof poe2OrOpts.getTgtLocations !== 'function') {
      return null;
    }
    return matchBossArenaTilesCore(poe2OrOpts, maybeOpts);
  }
  const activePoe2 = POE2Cache.getRawPOE2() || cachedPoe2;
  const opts = poe2OrOpts !== undefined ? poe2OrOpts : undefined;
  return matchBossArenaTilesCore(activePoe2, opts);
}

export default {
  matchBossArenaTiles,
};
