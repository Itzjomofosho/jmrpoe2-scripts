/**
 * POE2 Cache Utility
 * 
 * Provides per-frame caching for expensive POE2 API calls.
 * All scripts should import and use this instead of calling poe2 methods directly.
 * 
 * Usage:
 *   import { POE2Cache } from './poe2_cache.js';
 *   
 *   // In your main.js onDraw (ONLY ONCE per frame):
 *   POE2Cache.beginFrame();
 *   
 *   // In any script:
 *   const player = POE2Cache.getLocalPlayer();  // Cached per frame
 *   const entities = POE2Cache.getEntities();   // Cached per frame
 * 
 * Benefits:
 * - Reduces redundant API calls within a single frame
 * - Shared cache across all scripts that use this module
 * - Automatic cache invalidation per frame
 * - Area change detection to clear stale data
 * 
 * IMPORTANT: Only call beginFrame() ONCE per frame (in main.js)!
 * Individual plugins should NOT call beginFrame().
 */

const poe2 = new POE2();

// Frame tracking
let frameCounter = 0;

// Area change tracking
let lastAreaHash = null;
let areaChangeCount = 0;

// Cached data
let cachedPlayer = null;
let cachedPlayerFrame = -1;

let cachedEntities = null;   // the last getEntities result, for the diagnostics
let entityMemo = new Map();  // cache key -> this frame's result: queries in one frame don't evict each other
let entityMemoFrame = -1;
let entityById = new Map();  // getEntity(id) -> this frame's answer
let entityByIdFrame = -1;
let cutLogged = new Set();   // query keys whose cap cut was logged in this area

// Shared per-frame entity scan: ONE getEntities() call that the hot per-frame consumers
// (ESP, auto-attack) all read and then filter in JS, instead of each doing its own C++ scan.
// includeBuffs so auto-attack's rotation conditions work; radius covers the widest hot
// consumer and callers filter tighter in JS. NOT for far/special queries (boss checkpoints,
// nameContains, includeTileEntities, lightweight:false boss reads) -- those keep their own call.
let cachedShared = null;
let cachedSharedFrame = -1;
const SHARED_RADIUS = 500;
const SHARED_OPTIONS = { lightweight: true, includeBuffs: true, maxDistance: SHARED_RADIUS };

// Once per area per query: the engine's cap (128 unless `limit`) left matching entities out. Engines without the
// `more` count never log.
function noteCut(key, list) {
  if (!list || !(list.more > 0) || cutLogged.has(key)) return;
  cutLogged.add(key);
  console.log(`[POE2Cache] ${key} was cut to ${list.length}: ${list.more} more matching entities left out`);
}

// Buff check caches (for common buff checks)
let cachedHealthFlaskActive = null;
let cachedHealthFlaskFrame = -1;

let cachedManaFlaskActive = null;
let cachedManaFlaskFrame = -1;

let cachedCrossbowAmmo = null;
let cachedCrossbowAmmoFrame = -1;
const BASIC_ATTACK_TYPE_ID = 0xB188;  // MeleeCrossbow: the crossbow's default attack, which basic bolts fire

// Diagnostics
let lastDiagnosticFrame = 0;
const DIAGNOSTIC_INTERVAL = 300;  // Log every 300 frames (~5 seconds at 60fps)
let entityReadCount = 0;
let playerReadCount = 0;

/**
 * POE2 Cache - Shared caching utility for all scripts
 */
export const POE2Cache = {
  /**
   * Call this at the start of each frame (in onDraw)
   * IMPORTANT: Only call this ONCE per frame (in main.js)!
   * Individual plugins should NOT call beginFrame().
   *
   * Increments the frame counter to invalidate stale caches
   * Also checks for area changes to clear all cached data
   */
  beginFrame() {
    // Simply increment frame counter - this invalidates all per-frame caches
    frameCounter++;
    // Drop last frame's lists now, not at the first query: held past a minor GC they'd be promoted. (The diagnostics
    // keep the last getEntities list.)
    entityMemo.clear();
    entityById.clear();
    cachedShared = null;
    
    // Check for area change using terrain info (lightweight check)
    this._checkAreaChange();
    
    // Periodic diagnostics
    if (frameCounter - lastDiagnosticFrame >= DIAGNOSTIC_INTERVAL) {
      this._logDiagnostics();
      lastDiagnosticFrame = frameCounter;
    }
  },
  
  /**
   * Check if area has changed and clear caches if so
   * Uses multiple signals: terrain dimensions AND player entity address
   * @private
   */
  _checkAreaChange() {
    try {
      const terrain = poe2.getTerrainInfo();
      
      // Use multiple signals for area change detection:
      // 1. Terrain dimensions (can be same across some areas)
      // 2. Player entity address (changes on area load)
      // This makes detection more reliable
      let terrainHash = terrain && terrain.isValid 
        ? `${terrain.width}x${terrain.height}` 
        : null;
      
      // ALWAYS get fresh player address for area change detection
      // Don't use cached player - it's stale after death/loading screen
      let playerAddr = null;
      let freshPlayer = null;
      try {
        freshPlayer = poe2.getLocalPlayer();
        if (freshPlayer && freshPlayer.address) {
          playerAddr = freshPlayer.address;
        }
      } catch (e) {
        // Player read failed, use null
      }
      playerReadCount++;
      
      const areaHash = terrainHash ? `${terrainHash}@${playerAddr || 0}` : null;
      
      if (areaHash !== lastAreaHash) {
        if (lastAreaHash !== null) {
          // Area actually changed (not just initial load)
          areaChangeCount++;
          console.log(`[POE2Cache] Area changed: ${lastAreaHash} -> ${areaHash} (change #${areaChangeCount})`);
          
          // Clear all caches on area change
          this.invalidateAll();
          
          // Force garbage collection hint by nulling references
          cachedEntities = null;
        }
        lastAreaHash = areaHash;
      }
      // This read is the frame's player (of the new area after a change): getLocalPlayer() returns it instead of
      // reading again.
      cachedPlayer = freshPlayer;
      cachedPlayerFrame = frameCounter;
    } catch (e) {
      // Terrain read failed, likely not in game
      if (lastAreaHash !== null) {
        console.log(`[POE2Cache] Left game area, clearing cache`);
        this.invalidateAll();
        lastAreaHash = null;
      }
    }
  },
  
  /**
   * Log diagnostic information
   * @private
   */
  _logDiagnostics() {
    const entityCount = cachedEntities ? cachedEntities.length : 0;
    console.log(`[POE2Cache] Frame ${frameCounter}: ${entityCount} entities, ` +
                `${entityReadCount} entity reads, ${playerReadCount} player reads ` +
                `(last ${DIAGNOSTIC_INTERVAL} frames)`);

    // Reset counters
    entityReadCount = 0;
    playerReadCount = 0;
  },
  
  /**
   * Get current frame number (for debugging)
   */
  getFrameNumber() {
    return frameCounter;
  },
  
  /**
   * Get area change count (for debugging)
   */
  getAreaChangeCount() {
    return areaChangeCount;
  },
  
  /**
   * Get local player with per-frame caching
   * Only calls poe2.getLocalPlayer() once per frame
   */
  getLocalPlayer() {
    if (cachedPlayerFrame !== frameCounter) {
      cachedPlayer = poe2.getLocalPlayer();
      cachedPlayerFrame = frameCounter;
      playerReadCount++;
    }
    return cachedPlayer;
  },
  
  /**
   * Get entities with per-frame caching
   * @param {number|object} options - Distance (number) or options object
   *   Options: { maxDistance, type, aliveOnly, monstersOnly }
   */
  getEntities(options = 0) {
    // Build cache key from options
    let cacheKey;
    if (typeof options === 'number') {
      cacheKey = options > 0 ? `entities_dist_${options}` : 'entities_all';
    } else if (typeof options === 'object') {
      // NOTE: every option that changes the RESULT must be in this key, or two different
      // queries in the same frame collide and the second gets the first's cached array.
      // includeBuffs/includeSkills change which components are read, so they belong here too.
      cacheKey = `entities_${options.maxDistance || 0}_${options.type || ''}_${options.subtype || ''}_${options.aliveOnly || false}_${options.monstersOnly || false}_${options.lightweight || false}_${options.includeBuffs || false}_${options.includeSkills || false}_${options.nameContains || ''}_${options.includeTileEntities || false}_${options.limit || 0}`;
    } else {
      cacheKey = 'entities_all';
    }
    
    if (entityMemoFrame !== frameCounter) {
      entityMemo.clear();
      entityMemoFrame = frameCounter;
    }
    let result = entityMemo.get(cacheKey);
    if (result === undefined) {
      result = poe2.getEntities(options);
      entityMemo.set(cacheKey, result);
      entityReadCount++;
      noteCut(cacheKey.replace(/^entities_(dist_)?[^_]*/, 'entities_r*'), result);  // by query shape, not radius
    }
    cachedEntities = result;
    return result;
  },

  /**
   * Shared per-frame entity list for the hot, every-frame, NEARBY consumers (ESP,
   * auto-attack). Does ONE poe2.getEntities() scan per frame and returns it to all callers,
   * who then filter in JS (distance, type, alive). This replaces ESP + auto-attack each
   * triggering their own full C++ scan every frame.
   *
   * Returns the widest set a hot consumer needs (lightweight + buffs, within SHARED_RADIUS,
   * capped at the native 128-nearest). Do NOT use for far/boss/checkpoint/tile/nameContains
   * queries -- those have their own getEntities() calls and must stay independent so the
   * upcoming "path to a far boss" feature isn't constrained by this radius/cap.
   */
  getSharedEntities() {
    if (cachedSharedFrame !== frameCounter) {
      cachedShared = poe2.getEntities(SHARED_OPTIONS) || [];
      cachedSharedFrame = frameCounter;
      entityReadCount++;
      noteCut('shared', cachedShared);
    }
    return cachedShared;
  },

  /**
   * One entity of the shared list by id (lightweight + buffs, within SHARED_RADIUS), also when the cap left it out
   * of getSharedEntities(): for following a target. Only when the shared list was cut and the id is not in it does
   * this ask the engine for that one entity (poe2.getEntity). Older engines report no cut, so they get the shared
   * list's answer. null when the entity is gone. Cached per frame.
   */
  getEntity(id) {
    if (!id) return null;
    if (entityByIdFrame !== frameCounter) {
      entityById.clear();
      entityByIdFrame = frameCounter;
    }
    if (entityById.has(id)) return entityById.get(id);
    let found = null;
    const shared = this.getSharedEntities();
    for (const e of shared) {
      if (e && e.id === id) { found = e; break; }
    }
    if (!found && shared.more > 0 && typeof poe2.getEntity === 'function') {
      found = poe2.getEntity(id, SHARED_OPTIONS) || null;
      entityReadCount++;
    }
    entityById.set(id, found);
    return found;
  },
  
  /**
   * Get nearby entities only (optimized for performance)
   * @param {number} maxDistance - Max distance from player (default 300)
   */
  getNearbyEntities(maxDistance = 300) {
    return this.getEntities(maxDistance);
  },
  
  /**
   * Get alive hostile monsters only - HIGHLY OPTIMIZED for auto-attack
   * All filtering happens in C++, returns only valid attack targets
   * @param {number} maxDistance - Max distance from player (default 300)
   */
  getHostileMonsters(maxDistance = 300) {
    return this.getEntities({ maxDistance, monstersOnly: true });
  },
  
  /**
   * Check if health flask is active (cached per frame)
   */
  isHealthFlaskActive() {
    if (cachedHealthFlaskFrame === frameCounter) {
      return cachedHealthFlaskActive;
    }
    
    const player = this.getLocalPlayer();
    if (!player) {
      cachedHealthFlaskActive = false;
      cachedHealthFlaskFrame = frameCounter;
      return false;
    }
    
    let result = false;
    if (player.buffs && player.buffs.length > 0) {
      for (const buff of player.buffs) {
        if (buff.name && buff.name.includes("flask_effect_life")) {
          result = true;
          break;
        }
      }
    }
    
    cachedHealthFlaskActive = result;
    cachedHealthFlaskFrame = frameCounter;
    return result;
  },
  
  /**
   * Check if mana flask is active (cached per frame)
   */
  isManaFlaskActive() {
    if (cachedManaFlaskFrame === frameCounter) {
      return cachedManaFlaskActive;
    }
    
    const player = this.getLocalPlayer();
    if (!player) {
      cachedManaFlaskActive = false;
      cachedManaFlaskFrame = frameCounter;
      return false;
    }
    
    let result = false;
    if (player.buffs && player.buffs.length > 0) {
      for (const buff of player.buffs) {
        if (buff.name && buff.name.includes("flask_effect_mana")) {
          result = true;
          break;
        }
      }
    }
    
    cachedManaFlaskActive = result;
    cachedManaFlaskFrame = frameCounter;
    return result;
  },
  
  /**
   * Check if player has a specific buff (cached per frame)
   * @param {string} buffNamePart - Part of buff name to search for
   */
  hasBuff(buffNamePart) {
    const player = this.getLocalPlayer();
    if (!player || !player.buffs) return false;
    
    for (const buff of player.buffs) {
      if (buff.name && buff.name.includes(buffNamePart)) {
        return true;
      }
    }
    return false;
  },
  
  /**
   * Player's crossbow ammo (cached per frame), from the game's own ammo manager. Ammo is not a buff.
   * Returns { loaded, all } or null when the player has no crossbow ammo skills. Each entry is
   * { name, ammoSkill, bolts, maxBolts, loaded }: name is "Basic" for plain bolts, else the skill the
   * ammo fires (e.g. "FragmentationRounds"); ammoSkill is the load skill; `loaded` is the entry in the
   * crossbow (or null).
   */
  getCrossbowAmmo() {
    if (cachedCrossbowAmmoFrame === frameCounter) return cachedCrossbowAmmo;
    cachedCrossbowAmmoFrame = frameCounter;
    cachedCrossbowAmmo = null;
    const player = this.getLocalPlayer();
    if (!player || !player.address || typeof poe2.getCrossbowAmmo !== 'function') return null;
    let state = null;
    try { state = poe2.getCrossbowAmmo(player.address); } catch (e) { return null; }
    if (!state || !state.ammo) return null;
    const skills = player.activeSkills || [];
    const nameOf = s => (s && (s.skillName || s.resolvedName)) || '?';
    const all = state.ammo.map(a => {
      const fire = skills.find(s => s.skillPtr === a.fireSkill);
      return {
        name: fire && fire.typeId === BASIC_ATTACK_TYPE_ID ? 'Basic' : nameOf(fire),
        ammoSkill: nameOf(skills.find(s => s.skillPtr === a.ammoSkill)),
        bolts: a.bolts,
        maxBolts: a.maxBolts,
        loaded: a.loaded,
      };
    });
    cachedCrossbowAmmo = { loaded: all.find(a => a.loaded) || null, all };
    return cachedCrossbowAmmo;
  },

  /**
   * True when the loaded crossbow ammo's name or load skill contains `namePart` (case-insensitive),
   * e.g. "Fragmentation", "Permafrost", "Basic".
   */
  isCrossbowAmmoLoaded(namePart) {
    const ammo = this.getCrossbowAmmo();
    const t = String(namePart || '').trim().toLowerCase();
    if (!ammo || !ammo.loaded || !t) return false;
    return ammo.loaded.name.toLowerCase().includes(t) || ammo.loaded.ammoSkill.toLowerCase().includes(t);
  },

  /**
   * Get player health percentage (cached per frame)
   */
  getHealthPercent() {
    const player = this.getLocalPlayer();
    if (!player || !player.healthMax || player.healthMax <= 0) {
      return 100;
    }
    return (player.healthCurrent / player.healthMax) * 100;
  },
  
  /**
   * Get player mana percentage (cached per frame)
   */
  getManaPercent() {
    const player = this.getLocalPlayer();
    if (!player || !player.manaMax || player.manaMax <= 0) {
      return 100;
    }
    return (player.manaCurrent / player.manaMax) * 100;
  },
  
  /**
   * Get player ES percentage (cached per frame)
   */
  getESPercent() {
    const player = this.getLocalPlayer();
    if (!player || !player.esMax || player.esMax <= 0) {
      return 100;
    }
    return (player.esCurrent / player.esMax) * 100;
  },
  
  /**
   * Force cache invalidation
   * Called automatically on area change, but can be called manually if needed
   */
  invalidateAll() {
    cachedPlayerFrame = -1;
    entityMemoFrame = -1;
    entityMemo.clear();
    entityByIdFrame = -1;
    entityById.clear();
    cutLogged.clear();
    cachedSharedFrame = -1;
    cachedHealthFlaskFrame = -1;
    cachedManaFlaskFrame = -1;
    cachedCrossbowAmmoFrame = -1;

    // Also null the cached data to help GC
    cachedPlayer = null;
    cachedEntities = null;
    cachedShared = null;
    cachedHealthFlaskActive = null;
    cachedManaFlaskActive = null;
    cachedCrossbowAmmo = null;
    
    console.log(`[POE2Cache] All caches invalidated`);
  },
  
  /**
   * Get raw poe2 instance for uncached calls
   * Use this for methods that don't need caching (sendPacket, etc.)
   */
  getRawPOE2() {
    return poe2;
  },
  
  /**
   * Get cache statistics for debugging
   */
  getStats() {
    return {
      frameCounter,
      areaChangeCount,
      lastAreaHash,
      entityCount: cachedEntities ? cachedEntities.length : 0,
      hasPlayer: cachedPlayer !== null,
      entityReadCount,
      playerReadCount
    };
  },

  // =====================================================================
  // SHARED MOVEMENT LOCK
  // Other plugins (opener, pickit) call requestMovementLock() when they
  // send an interact/pickup packet. The mapper checks isMovementLocked()
  // before sending its own movement commands, yielding control briefly.
  // =====================================================================
  _movementLockUntil: 0,
  _movementLockSource: '',

  /**
   * Request exclusive movement control for a duration.
   * Called by opener/pickit when they send an interact packet
   * (the game auto-walks to the target).
   * @param {string} source - Who requested the lock ('opener', 'pickit')
   * @param {number} durationMs - How long to hold the lock (default 1500ms)
   */
  requestMovementLock(source, durationMs = 1500) {
    const until = Date.now() + durationMs;
    // Only extend, never shorten an existing lock
    if (until > this._movementLockUntil) {
      this._movementLockUntil = until;
      this._movementLockSource = source;
    }
  },

  /**
   * Check if movement is currently locked by another plugin.
   * @returns {{ locked: boolean, source: string, remainingMs: number }}
   */
  isMovementLocked() {
    const now = Date.now();
    if (now < this._movementLockUntil) {
      return {
        locked: true,
        source: this._movementLockSource,
        remainingMs: this._movementLockUntil - now
      };
    }
    return { locked: false, source: '', remainingMs: 0 };
  },

  // =====================================================================
  // INTERACTION CLAIM: the game has ONE action slot -- a pickup/open packet
  // REPLACES whatever action is in flight. Without coordination, pickit
  // (one packet per pass across DIFFERENT items) and the opener cancel each
  // other's auto-walks: only the last-fired target gets serviced, everyone
  // else burns a retry attempt, and 3 burned attempts = a map-long ban
  // ("doesn't pick up X" / "doesn't open"). One claim at a time, TTL-bounded
  // so a stuck target can never wedge the slot.
  // =====================================================================
  _interactClaim: { source: '', targetId: 0, until: 0 },

  /** Claim the action slot for one target. Returns false while another source's claim is live. */
  claimInteraction(source, targetId, durationMs = 1500) {
    const now = Date.now();
    const c = this._interactClaim;
    if (c.until > now && c.source !== source) return false;
    this._interactClaim = { source, targetId, until: now + durationMs };
    return true;
  },

  /** The live claim, or null. { source, targetId, remainingMs } */
  interactionClaim() {
    const c = this._interactClaim;
    const now = Date.now();
    if (c.until > now) return { source: c.source, targetId: c.targetId, remainingMs: c.until - now };
    return null;
  },

  /** Release own claim early (target picked/opened/despawned). */
  releaseInteraction(source) {
    if (this._interactClaim.source === source) this._interactClaim.until = 0;
  }
};

// Also export the raw poe2 for convenience
export { poe2 };

console.log("[POE2Cache] Shared caching utility loaded (v3 - simplified frame counter)");
