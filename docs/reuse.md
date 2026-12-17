# Reuse: where each concern lives

Read this before adding a helper. Each concern should have one implementation; this page says where it is and what to
call. A new shared piece adds its row here in the same commit. Files are in `scripts/poe2-scripts/`.

## Shared pieces

| Concern | Where | Call | Do not |
|---|---|---|---|
| The engine object | `poe2_cache.js` | `import { poe2 } from './poe2_cache.js'` | `new POE2()` in a new file |
| You | `POE2Cache` | `getLocalPlayer()`, `getHealthPercent()`, `getManaPercent()`, `getESPercent()`, `hasBuff(part)` | read the player more than once a frame |
| Nearby entities, every frame | `POE2Cache` | `getSharedEntities()`, then filter in JS | a scan of your own |
| One nearby entity by id (a target you follow) | `POE2Cache` | `getEntity(id)`: on engines with `poe2.getEntity`, also finds it when the shared list's cap left it out | search `getSharedEntities()` for the id |
| Other entity queries | `POE2Cache` | `getEntities({ maxDistance, type, ... })`, `getHostileMonsters(dist)` | `poe2.getEntities()` in per-frame code |
| Flask running | `POE2Cache` | `isHealthFlaskActive()`, `isManaFlaskActive()` | search the buffs again |
| Crossbow ammo | `POE2Cache` | `getCrossbowAmmo()`, `isCrossbowAmmoLoaded(part)` | look for it in the buffs: ammo is not a buff |
| Area changed | `POE2Cache` | `getAreaChangeCount()`: compare with the last value | compare area names |
| Who may interact | `POE2Cache` | `claimInteraction(source, id, ms)`, `interactionClaim()`, `releaseInteraction(source)` | send a pickup or open packet without a claim in new code (only `pickit` and `opener` take one today) |
| Who may walk, between plugins | `POE2Cache` | `requestMovementLock(source, ms)`, `isMovementLocked()` | walk while another plugin holds it |
| Settings | `Settings.js` | `get(plugin, defaults)`, `set(plugin, key, value)`, `setMultiple(plugin, values)` | a settings file of your own |
| Movement packets | `movement.js` | `sendMoveGridDir(dx, dy)`, `stopMovement()`, `sendBotMoveTo(dx, dy)` | build a move packet elsewhere |
| Movement in the mapper | `movement_intents.js` | `MI.walk`, `MI.step`, `MI.hold`, ... with a `MOV` owner token | call a walker or `movement.js` from mapper code |
| Skill packets | `rotation_builder.js` | `buildTargetPacket`, `sendHover` (send before a cast at an entity), `buildSelfPacket`, `buildDirectionalPacket`, `executeChanneledSkill`, `sendStopAction` | write the bytes out again |
| Find a skill | `rotation_builder.js` | `findSkillByName(name)`, `getActiveSkills()` | store a skill's slot: it differs per character |
| Bag and stash | `inventory.js` | `readInventory`, `canFit`, `freeSlots`, `getStashTabs`, `moveToStash`, `moveByHandle`, `INV` | read inventory memory |
| Item filter | `pickit.js` | `matchesFilterRules`, `getItemData` | a second rule matcher |
| Boss arena position | `targets_db.js` | `matchBossArenaTiles()`; add a map to `TARGETS_DB` | a pattern list in the mapper |
| UI tree | `ui_tree.js` | `uiRoot`, `uiChildren`, `uiText`, `uiVisible` | raw offsets in a plugin |
| Stat names | engine | `poe2.getStatNames()`, once: about 30,000 strings; `[]` until the table can be read | a stat number, `game_stats.json` |

## Paths and sight

| Question | Call |
|---|---|
| Route to somewhere far, or not explored yet | `poe2.radarFindPath(fx, fy, tx, ty)`. Null when there is no route or the radar is not ready |
| The same, when `radarFindPath` gives nothing | `poe2.macroPathTo(...)`. Coarse, knows nothing about height |
| Route over ground already explored | `poe2.findPathBFS(...)`. Cached per target |
| Is this spot walkable | `poe2.isWalkable(x, y)`. Unexplored ground also answers false, and rocks and props are not seen |
| Can I shoot it | `poe2.hasLineOfFire(...)` |
| Can I walk straight to it | `poe2.isWithinLineOfSight(...)` |

Positions are grid units unless the name says world. World = grid × 250 / 23. `worldToScreen` takes world units.

## Known copies

These already exist more than once. When a patch changes one, change them all. If you are working in one of these
places anyway, that is a good moment to move it into the shared file.

| What | Copies in | Should be in |
|---|---|---|
| Interact packet (open, pick up, take) | `entity_actions.js`, `mapper.js`, `opener.js`, `pickit.js`, `portal_taker.js` | one builder |
| Stop action packet | `entity_actions.js`, `rotation_builder.js`, and written out several times in `mapper.js` | `rotation_builder.js` `sendStopAction` |
| Atlas travel packet | `atlas_plugin.js`, and several times in `mapper.js` | one builder |
| `angleToDeltas` | `auto_dodge_core.js`, `rotation_builder.js` | `rotation_builder.js` |
| Escaping `%` for ImGui | `atlas_plugin.js`, `bindings_test.js`, `buff_viewer.js`, `stash_sorter.js` | one exported `esc()` |
| Grid to world ratio | `auto_dodge_core.js`, `esp.js`, `map_content.js`, `mapper.js` | one exported constant |
