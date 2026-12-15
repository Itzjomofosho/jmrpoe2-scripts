export function fullPresetPatch(presets, patch, defaults, field = 'patch', keep = null) {
  const out = {};
  const own = Object.prototype.hasOwnProperty;
  for (let i = 0; i < presets.length; i++) {
    const p = presets[i] && presets[i][field];
    if (!p) continue;
    for (const k of Object.keys(p)) {
      if (own.call(out, k) || own.call(patch, k) || (keep && keep.indexOf(k) >= 0)) continue;
      if (defaults && own.call(defaults, k)) out[k] = defaults[k];
    }
  }
  for (const k of Object.keys(patch)) out[k] = patch[k];
  return out;
}
