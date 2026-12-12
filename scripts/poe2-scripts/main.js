/**
 * POE2 Main Script
 * 
 * Loads plugins for POE2 overlay functionality.
 * 
 * IMPORTANT: This is the ONLY place where POE2Cache.beginFrame() should be called!
 * Individual plugins should NOT call beginFrame() - they use the shared cache.
 * 
 * NOTE: All imported plugin files MUST exist or the script will fail to load.
 * Comment out any imports for plugins you want to disable.
 */

import { POE2Cache } from './poe2_cache.js';
import { chickenPlugin } from './chicken.js';
import { entityExplorerPlugin } from './entity_explorer.js';
import { entityActionsPlugin } from './entity_actions.js';
import { espPlugin } from './esp.js';
import { portalTakerPlugin } from './portal_taker.js';
import { openerPlugin } from './opener.js';
import { pickitPlugin } from './pickit.js';
import { atlasPlugin } from './atlas_plugin.js';
import { mapperPlugin } from './mapper.js';
import { bindingsTestPlugin } from './bindings_test.js';
import { mapContentPlugin } from './map_content.js';
import { inventoryViewerPlugin } from './inventory_viewer.js';
import { stashSorterPlugin } from './stash_sorter.js';
import { buffViewerPlugin } from './buff_viewer.js';

console.log("========================================");
console.log("POE2 Main Script Starting!");
console.log("========================================");

// Register plugins - each in its own try/catch so one failure doesn't stop others
console.log("Registering plugins...");
let registered = 0;

try { Plugins.register("chicken", chickenPlugin, true); registered++; }
catch (e) { console.error("✗ Failed to register chicken:", e); }

try { Plugins.register("entity_explorer", entityExplorerPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register entity_explorer:", e); }

try { Plugins.register("entity_actions", entityActionsPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register entity_actions:", e); }

try { Plugins.register("esp", espPlugin, true); registered++; }
catch (e) { console.error("✗ Failed to register esp:", e); }

try { Plugins.register("portal_taker", portalTakerPlugin, true); registered++; }
catch (e) { console.error("✗ Failed to register portal_taker:", e); }

try { Plugins.register("opener", openerPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register opener:", e); }

try { Plugins.register("pickit", pickitPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register pickit:", e); }

try { Plugins.register("atlas_explorer", atlasPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register atlas_explorer:", e); }

try { Plugins.register("mapper", mapperPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register mapper:", e); }

try { Plugins.register("bindings_test", bindingsTestPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register bindings_test:", e); }

try { Plugins.register("map_content", mapContentPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register map_content:", e); }

try { Plugins.register("inventory_viewer", inventoryViewerPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register inventory_viewer:", e); }

try { Plugins.register("stash_sorter", stashSorterPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register stash_sorter:", e); }

try { Plugins.register("buff_viewer", buffViewerPlugin, false); registered++; }
catch (e) { console.error("✗ Failed to register buff_viewer:", e); }

console.log(`✓ ${registered} core plugins registered`);

// ============================================================
// Community Scripts Auto-Discovery
// ============================================================
// Community scripts live in CommunityScripts/<AuthorOrPlugin>/main.js
// Each main.js should default-export an object with:
//   {
//     name: string,          // Plugin name (used for registration)
//     author: string,        // Author name (shown in plugin browser)
//     description?: string,  // Short description (shown on hover)
//     plugin: { onDraw?, onDrawUI?, onTick?, onEnable?, onDisable? }
//   }
// The plugin will appear as [Community] in the plugin browser with "by <author>".
// ============================================================
// Community script loading uses dynamic import() which returns a promise.
// Top-level await isn't supported in this SpiderMonkey build, so we use
// an async IIFE that logs results when done.
let communityLoaded = 0;
(async () => {
  try {
    const dirs = Plugins.listDirectory('CommunityScripts');
    if (dirs && dirs.length > 0) {
      console.log(`Found ${dirs.length} community script folder(s): ${dirs.join(', ')}`);
      for (const dir of dirs) {
        try {
          const mod = await import(`./CommunityScripts/${dir}/main.js`);
          const meta = mod.default || mod;
          if (!meta || !meta.name || !meta.plugin) {
            console.warn(`✗ CommunityScripts/${dir}/main.js: missing 'name' or 'plugin' export, skipping`);
            continue;
          }
          // Inject community flag and author into the plugin object for the C++ side
          const pluginObj = meta.plugin;
          if (meta.author) pluginObj.author = meta.author;
          if (meta.description) pluginObj.description = meta.description;
          pluginObj.community = true;

          Plugins.register(meta.name, pluginObj, false);
          communityLoaded++;
          console.log(`✓ Community: ${meta.name}${meta.author ? ` by ${meta.author}` : ''}`);
        } catch (e) {
          // A folder without main.js is plugin data (e.g. QuestTracker/data read by SpikenQOL), not a plugin.
          let hasMain = true;
          if (typeof fs !== 'undefined') {
            try { fs.access(`CommunityScripts/${dir}/main.js`, 0); } catch (_) { hasMain = false; }
          }
          if (hasMain) console.error(`✗ Failed to load CommunityScripts/${dir}: ${e}`);
          else console.log(`CommunityScripts/${dir}: no main.js, skipped`);
        }
      }
    }
  } catch (e) {
    // listDirectory may not be available on older builds
    console.log(`Community script discovery skipped: ${e}`);
  }
  console.log(`✓ ${registered} core + ${communityLoaded} community plugins loaded`);
})();

console.log("Main script initialization complete");
console.log("========================================");

// Required tick function - called every frame
// NOTE: Must be assigned to globalThis for the framework to find it!
function tick() {
  // IMPORTANT: Call beginFrame() ONCE per frame, BEFORE any plugin code runs
  // This invalidates per-frame caches and checks for area changes
  POE2Cache.beginFrame();
  
  // Framework calls plugin onDraw() functions after this
}

// Assign to global scope so the framework can find it
// (ES modules don't automatically expose exports as globals)
globalThis.tick = tick;

// Also export for module compatibility
export { tick };
