# jmrpoe2-scripts

The JavaScript plugins for JMR PoE2, a Path of Exile 2 overlay: ESP, flask and loot helpers, a skill rotation
builder, stash tools and an automatic mapper. They run inside the `jmrpoe2` engine, which is a separate private
repository. Without the engine they do nothing.

Automation is against the game's terms of service and can cost you the account. Use it at your own risk.

## Install and update

Press **Update Scripts** in the JMR loader. It needs [Git](https://git-scm.com/) installed. It downloads `main` and
copies everything under `scripts/` into the `scripts\` folder next to the loader:

- A file that differs from this repo is overwritten, so keep your own changes in your own plugin folder.
- A file this repo used to ship and no longer does is deleted.
- Files that never came from this repo, such as your community plugins, are left alone.
- Settings, rotations and loot filters live in `data\` and are not touched.

To install by hand, copy the `scripts\` folder next to `jmrpoe2.dll`.

## Keys

| Key | Does |
|---|---|
| **F12** | Shows or hides all plugin windows, including the POE2 Suite window where you turn plugins on and off |
| **End** | Reloads all scripts |
| **Home** | Opens the console |
| **F7** | Starts and stops the mapper (change it in the mapper's window) |
| **F8** | Starts and stops the quest automator (change it in its window) |
| **Ctrl+K** | Command palette in the POE2 Suite window |
| **Ctrl+Shift+End** | Stops every bot, also with the UI hidden. Off until you enable it under Session Guard |

Portal Taker has no hotkey until you set one in its window.

## Plugins

All plugins live in one window, **POE2 Suite**, which is the only plugin the engine sees. "On" means on by default.
After that, the suite remembers your choice.

| Plugin | On | What it does |
|---|---|---|
| `chicken` | yes | Uses life and mana flasks below a threshold. Can also disconnect at low life (off until you enable it) |
| `esp` | yes | Draws health bars, circles and names on monsters, players, chests and dangerous ground |
| `portal_taker` | yes | A button and a hotkey that take the nearest portal |
| `hover_inspector` | yes | A card for the item under the cursor: price, affixes, unique and waystone checks |
| `entity_actions` | | Auto-attack, quick actions and the skill rotation builder |
| `pickit` | | Picks up items that match your filter rules |
| `opener` | | Opens chests, shrines and doors nearby. Strongboxes are a separate switch |
| `mapper` | | Runs maps by itself. Needs `entity_actions` for fighting, `pickit` and `opener` for loot |
| `quest_automator` | | Runs the campaign by itself, Acts 1 to 6: quests, NPCs, bosses and travel |
| `party_follower` | | Follows the party leader, also through portals, and keeps aura buffs up |
| `passive_tree_planner` | | Reads a PoB2 tree link and shows what to allocate; browses the character and atlas trees |
| `runecraft_helper` | | Prices runeshape combinations; a searchable list of socketable augments |
| `sekhema_helper` | | Trial of the Sekhemas: route planner, honour guard and vault solver |
| `chaos_trial_helper` | | Trial of Chaos: tracker, risk scorer and room solver |
| `stash_sorter` | | Moves items from your bag into stash tabs by rule |
| `inventory_viewer` | | Lists what is in your bag and stash, with mods |
| `buff_viewer` | | Shows buff names on you and on monsters, for use in rotation conditions |
| `atlas_explorer` | | Information about atlas nodes |
| `map_content` | | Tracks a map's content and what is finished |
| `entity_explorer` | | Developer tool: browse every entity and its data |
| `bindings_test` | | Developer tool: map markers and objectives as the engine reads them |
| `action_test` | | Developer tool: packet tests. Uses `addSendListener`, see the Hard constraints in CLAUDE.md |

The radar and the zoom are part of the engine, not of this repo.

## Where your data is

Everything is under the folder that holds `jmrpoe2.dll`:

| Path | What |
|---|---|
| `data\settings.json` | Plugin settings, one set per character |
| `data\poe2-scripts\` | Rotations (`rotations_v2.json`), loot filters (`pickit_filters.json`), the mapper's log and saved state |
| `data\stash_sorter.json` | Stash sorter rules |
| `settings.json` | Engine settings, and which plugins are on |
| `logs\JmrD2R_full.txt` | Everything from the last session, engine and scripts. Attach this to a bug report |
| `logs\quest_decisions.jsonl`, `logs\runs.jsonl` | Why the quest automator chose each step; one line per finished bot run |

## Write your own plugin

Make a folder in `scripts\poe2-scripts\CommunityScripts\` with a `main.js`, then press **End**. It shows up in the
Plugin Browser as a community plugin, and updates never touch it.

```js
const plugin = {
  onDrawUI() {                       // every frame while the UI is shown (F12)
    ImGui.begin('My Plugin');
    ImGui.text('Hello');
    ImGui.end();
  },
};

export default { name: 'my_plugin', author: 'You', description: 'What it does', plugin };
```

| Callback | When it runs |
|---|---|
| `onEnable()` / `onDisable()` | The plugin is turned on or off |
| `onTick()` | Every frame, before drawing |
| `onDraw()` | Every frame, even with the UI hidden. For overlays |
| `onDrawUI()` | Every frame while the UI is shown. For windows |

Game data comes from `POE2Cache` (import it from `../../poe2_cache.js`), which reads each thing once per frame for all
plugins. The engine's full API is described in the `sdk\*.d.ts` files next to the loader. `ImGui`, `Plugins`, `fs` and
`POE2` are globals, so they need no import.

`CommunityScripts/ExamplePlugin/main.js` is a complete example. Read the "Hard constraints" section of
[CLAUDE.md](CLAUDE.md) before you send packets or read memory: mistakes there disconnect or crash the game.

## What is in this repo

Everything under `scripts/` is shipped to users. Documentation stays outside it.

| Path | What |
|---|---|
| `scripts/poe2-scripts/main.js` | Entry point: registers the plugins above inside POE2 Suite and finds community plugins |
| `command_center.js`, `core/unified_menu_host.js` | The POE2 Suite window and the host that runs every plugin inside it |
| `core/` | Shared code: packets (`packets.js`), memory offsets (`offsets.js`), the GUI kit (`imgui_theme.js`), saved state (`safe_store.js`), combat, navigation (`nav/`, `explore/`), session tools (`session/`) |
| `mapper/` | The mapper's parts: state, UI, hideout, map mechanics |
| `quest/` | The quest automator: step catalog, engine, planner, UI, and its step data in `quest/data/` |
| `generated/` | Game data tables made by a generator that is not in this repo. Do not edit by hand |
| `scripts/poe2-scripts/<plugin>.js` | One file per plugin. The file name is the plugin's, except `atlas_plugin.js` (`atlas_explorer`) |
| `poe2_cache.js` | Game data read once per frame and shared; also decides which plugin may move or interact |
| `Settings.js` | Settings per character |
| `movement.js`, `inventory.js`, `ui_tree.js` | Movement packets; bag and stash; reading the game's UI tree |
| `rotation_builder.js` | The rotation builder inside `entity_actions`, and the skill packets every plugin uses |
| `auto_dodge_core.js` | Dodging, used by the mapper |
| `navigator.js`, `movement_intents.js`, `movement_broker.js`, `route_policy.js`, `visited_trail.js`, `targets_db.js`, `map_audit.js` | Parts of the mapper: where to go, who may move, routes, walked ground, boss arenas, the map log |
| `game_stats.json` | Stat names for `entity_explorer`. Older than game version 1.0 |
| `action_test.js` | The `action_test` developer plugin above, off by default |
| `scripts/poe2-scripts/package.json` | **The engine needs this.** It loads a folder only if this file is there, and starts the file named in `entry` (`main.js`). Do not delete or rename it |
| `scripts/package.json` | A copy one level up, for Node and editors. The engine does not read it |
| `settings.json` (repo root) | An old sample of engine settings. Nothing reads it from here |
| [docs/reuse.md](docs/reuse.md) | Where each shared piece lives and what to call |
| [CLAUDE.md](CLAUDE.md) | The rules for changing anything here, for people and for AI agents |

## Contributing

Read [CLAUDE.md](CLAUDE.md) first. In short: test in game before you push, because `main` is what users download.

```
node --check scripts/poe2-scripts/<file>.js          # every file you changed
node scripts/poe2-scripts/route_policy.test.mjs      # the mapper's route tests
```

`scripts/poe2-scripts/tests/` is ignored by git so that Update Scripts never ships it. If you have a copy, run it with
`node --test --test-concurrency=2 scripts/poe2-scripts/tests/*.test.mjs`. About 17 of its tests need developer tools
that are not in this repo (the data generator, the release builder, `sdk/`) and fail without them.
