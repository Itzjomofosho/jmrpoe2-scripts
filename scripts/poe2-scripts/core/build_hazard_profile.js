import { POE2Cache } from '../poe2_cache.js';
import { Settings } from '../Settings.js';
import { onSessionReset } from './unified_menu_host.js';

export const SHARED_BUILD_HAZARD_NS = 'shared_build_hazard';

const OVERRIDE_KEYS = Object.freeze([
  'isCI',
  'isES',
  'isLowChaosRes',
  'isMinion',
  'vetoNoRegen',
  'vetoMinusMaxRes',
  'vetoElePen',
  'vetoBurningGround',
  'vetoChaosDmg',
  'vetoEnfeeble',
  'vetoTempChains',
  'vetoLessCooldown',
  'vetoEleReflect',
  'vetoPhysReflect',
  'vetoNoLeech',
]);

const DEFAULT_SHARED_OVERRIDES = Object.freeze({
  mode: 'auto',
  presetId: 'auto',
  isCI: null,
  isES: null,
  isLowChaosRes: null,
  isMinion: null,
  vetoNoRegen: null,
  vetoMinusMaxRes: null,
  vetoElePen: null,
  vetoBurningGround: null,
  vetoChaosDmg: null,
  vetoEnfeeble: null,
  vetoTempChains: null,
  vetoLessCooldown: null,
  vetoEleReflect: null,
  vetoPhysReflect: null,
  vetoNoLeech: null,
});

let _cachedRev = -1;
let _cachedOverrides = null;

function invalidateCache() {
  _cachedRev = -1;
  _cachedOverrides = null;
}

onSessionReset(() => {
  invalidateCache();
});

export function getSharedHazardRevision() {
  return typeof Settings.getRevision === 'function' ? Settings.getRevision(SHARED_BUILD_HAZARD_NS) : 0;
}

function readNullableBool(key) {
  const v = typeof Settings.peek === 'function' ? Settings.peek(SHARED_BUILD_HAZARD_NS, key, null) : null;
  return typeof v === 'boolean' ? v : null;
}

export function getSharedHazardOverrides() {
  const rev = getSharedHazardRevision();
  if (_cachedOverrides && _cachedRev === rev) {
    return _cachedOverrides;
  }
  const rawMode = typeof Settings.peek === 'function' ? Settings.peek(SHARED_BUILD_HAZARD_NS, 'mode', 'auto') : 'auto';
  const mode = rawMode === 'preset' || rawMode === 'custom' ? rawMode : 'auto';
  const rawPreset =
    typeof Settings.peek === 'function' ? Settings.peek(SHARED_BUILD_HAZARD_NS, 'presetId', 'auto') : 'auto';
  const out = {
    mode,
    presetId: typeof rawPreset === 'string' && rawPreset ? rawPreset : 'auto',
  };
  let hasOverrides = false;
  for (let i = 0; i < OVERRIDE_KEYS.length; i++) {
    const k = OVERRIDE_KEYS[i];
    const val = readNullableBool(k);
    out[k] = val;
    if (val !== null) hasOverrides = true;
  }
  out.hasOverrides = mode !== 'auto' && hasOverrides;
  _cachedRev = rev;
  _cachedOverrides = out;
  return out;
}

export function patchSharedHazardOverrides(patch, meta = null) {
  if (!patch || typeof patch !== 'object') return false;
  const next = {};
  if (meta && (meta.mode === 'auto' || meta.mode === 'preset' || meta.mode === 'custom')) {
    next.mode = meta.mode;
  } else {
    next.mode = 'custom';
  }
  if (meta && typeof meta.presetId === 'string') {
    next.presetId = meta.presetId;
  } else if (next.mode === 'custom') {
    next.presetId = 'custom';
  }

  for (let i = 0; i < OVERRIDE_KEYS.length; i++) {
    const k = OVERRIDE_KEYS[i];
    if (Object.prototype.hasOwnProperty.call(patch, k)) {
      const v = patch[k];
      next[k] = v === null || v === undefined ? null : Boolean(v);
    }
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'buildIsCI') && next.isCI === undefined) {
    next.isCI = patch.buildIsCI === null ? null : Boolean(patch.buildIsCI);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'buildCI') && next.isCI === undefined) {
    next.isCI = patch.buildCI === null ? null : Boolean(patch.buildCI);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'buildEsBuild') && next.isES === undefined) {
    next.isES = patch.buildEsBuild === null ? null : Boolean(patch.buildEsBuild);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'buildLowChaosRes') && next.isLowChaosRes === undefined) {
    next.isLowChaosRes = patch.buildLowChaosRes === null ? null : Boolean(patch.buildLowChaosRes);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'buildMinion') && next.isMinion === undefined) {
    next.isMinion = patch.buildMinion === null ? null : Boolean(patch.buildMinion);
  }

  if (next.isCI === true) {
    next.isLowChaosRes = false;
    next.vetoChaosDmg = false;
  }

  const ok = typeof Settings.setMultiple === 'function' ? Settings.setMultiple(SHARED_BUILD_HAZARD_NS, next) : false;
  invalidateCache();
  return ok;
}

export function resetSharedHazardToAuto() {
  const ok =
    typeof Settings.setMultiple === 'function'
      ? Settings.setMultiple(SHARED_BUILD_HAZARD_NS, { ...DEFAULT_SHARED_OVERRIDES })
      : false;
  invalidateCache();
  return ok;
}

function pickBool(overrideVal, fallbackVal) {
  if (typeof overrideVal === 'boolean') return overrideVal;
  return Boolean(fallbackVal);
}

function resolveOneVeto(shared, useOverrides, fb, key, defVal) {
  const fbVal = fb ? Boolean(fb[key]) : defVal;
  return useOverrides ? pickBool(shared[key], fbVal) : fbVal;
}

function resolveVetoFlags(shared, useOverrides, fb, isCI, defVetoChaos) {
  return {
    vetoNoRegen: resolveOneVeto(shared, useOverrides, fb, 'vetoNoRegen', true),
    vetoMinusMaxRes: resolveOneVeto(shared, useOverrides, fb, 'vetoMinusMaxRes', true),
    vetoElePen: resolveOneVeto(shared, useOverrides, fb, 'vetoElePen', true),
    vetoBurningGround: resolveOneVeto(shared, useOverrides, fb, 'vetoBurningGround', false),
    vetoEnfeeble: resolveOneVeto(shared, useOverrides, fb, 'vetoEnfeeble', false),
    vetoTempChains: resolveOneVeto(shared, useOverrides, fb, 'vetoTempChains', false),
    vetoLessCooldown: resolveOneVeto(shared, useOverrides, fb, 'vetoLessCooldown', false),
    vetoEleReflect: resolveOneVeto(shared, useOverrides, fb, 'vetoEleReflect', true),
    vetoPhysReflect: resolveOneVeto(shared, useOverrides, fb, 'vetoPhysReflect', false),
    vetoNoLeech: resolveOneVeto(shared, useOverrides, fb, 'vetoNoLeech', false),
    vetoChaosDmg: isCI ? false : resolveOneVeto(shared, useOverrides, fb, 'vetoChaosDmg', defVetoChaos),
  };
}

export function resolveUnifiedBuildHazardProfile(opts = null) {
  const o = opts && typeof opts === 'object' ? opts : {};
  let live = o.liveProfile !== undefined ? o.liveProfile : null;
  if (o.liveProfile === undefined && typeof POE2Cache.getBuildHazardProfile === 'function') {
    try {
      live = POE2Cache.getBuildHazardProfile(o.playerOverride || null);
    } catch (_) {
      live = null;
    }
  }

  const shared = getSharedHazardOverrides();
  const useOverrides = shared.mode !== 'auto' && (!o.playerOverride || o.applySharedOverrides === true);
  const fb = o.localFallback && typeof o.localFallback === 'object' ? o.localFallback : null;

  const liveCI = Boolean(live?.isCI ?? live?.ci);
  const liveES = Boolean(live?.isES ?? live?.esRecovery);
  const liveLowLife = Boolean(live?.isLowLife);
  const liveLowChaosRes = !liveCI && Boolean(live?.isLowChaosRes);
  const liveMinion = Boolean(live?.isMinion);
  const liveCrit = Boolean(live?.isCrit ?? live?.crit);
  const liveMana = Boolean(live?.manaReliant);
  const damageTypes = Array.isArray(live?.damageTypes) ? live.damageTypes : [];

  const isCI = useOverrides ? pickBool(shared.isCI, liveCI) : liveCI;
  const isES = useOverrides ? pickBool(shared.isES, isCI || liveES) : isCI || liveES;
  const isLowChaosRes = isCI ? false : useOverrides ? pickBool(shared.isLowChaosRes, liveLowChaosRes) : liveLowChaosRes;
  const isMinion = useOverrides ? pickBool(shared.isMinion, liveMinion) : liveMinion;

  const vetoes = resolveVetoFlags(shared, useOverrides, fb, isCI, !isCI && isLowChaosRes);

  return {
    ci: isCI,
    isCI,
    buildIsCI: isCI,
    esRecovery: isES,
    isES,
    isLowLife: liveLowLife,
    isLife: !isCI,
    isLowChaosRes,
    isMinion,
    crit: liveCrit,
    isCrit: liveCrit,
    manaReliant: liveMana,
    damageTypes,
    ...vetoes,
    sourceMode: useOverrides ? shared.mode : 'auto',
    presetId: useOverrides ? shared.presetId : 'auto',
    hasOverrides: useOverrides && shared.hasOverrides,
  };
}

export default {
  SHARED_BUILD_HAZARD_NS,
  getSharedHazardRevision,
  getSharedHazardOverrides,
  patchSharedHazardOverrides,
  resetSharedHazardToAuto,
  resolveUnifiedBuildHazardProfile,
};
