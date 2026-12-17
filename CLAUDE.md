# jmrpoe2-scripts — house rules

JavaScript plugins that run inside the `jmrpoe2` engine (its own private repo, with its own `CLAUDE.md`). `README.md`
lists the plugins and files; `docs/reuse.md` says where each shared piece lives. Read this before changing anything.
It is the shared rulebook for everyone working on the repo, human or agent.

## `main` ships to users

The loader's **Update Scripts** button clones `main` and copies everything under `scripts/` over the user's install.
There is no build, no review step and no release in between.

- **Nothing reaches `main` before it was tested in the game.** There is no offline test for most of this code: the
  live game is the test. Change it, say what to test, wait for the result, then commit.
- **Only put a file under `scripts/` if every user should get it.** Docs, notes and agent files go in the repo root or
  `docs/`. Deleting a file from `scripts/` deletes it from installs too.
- **This repo is public.** Never commit `handoff/`, logs, anything from `data/` (it holds character names), personal
  test plugins, account details or a path with a person's name in it.
- **A user may have older engine than scripts.** Before calling an engine function that is new, check it exists
  (`typeof poe2.x === 'function'`) and turn the feature off if it does not.

## The game runs a copy, not this repo

The game loads `<install>\scripts\poe2-scripts\`. That folder is a separate copy and is not a git repo.

1. Edit the install's copy and run `node --check` on it. A file with a syntax error takes every plugin down with it,
   because `main.js` imports them all.
2. Say it is ready. **The player presses End to reload, an agent never does**: a reload can land in the middle of a
   fight.
3. After it worked in game, copy the changed files here, and only those. Diff first: a merge may have made this repo
   newer than the install.

## Hard constraints: breaking these disconnects the player or crashes the game

**Never send a packet that was not captured from the client itself.** A wrong opcode, length or flag byte disconnects
at once. Opcodes and some marker bytes change with game patches, and the new value cannot be worked out from the old
one: capture the client doing the same action with the engine's `packet_viewer` plugin. Change one field at a time,
and only to values the client has been seen to send.

**Do game actions by packet, not by clicking the UI.** Packets do not depend on what is open or hovered, and they
survive patches better.

**Never register a packet listener from JavaScript** (`addSendListener`, `addReceiveListener`). The callback runs on
the game's network thread and locks the game up as soon as packets flow. Use `packet_viewer`.

**Never write game memory from a plugin** (`writeMemory`, `patchBytes`). One wrong pointer is an instant crash. If
something has to be written, that is engine work.

**Never hold up a frame.** Scripts run on the game's own window thread. After a few seconds without a frame the server
drops the connection. No large loops over `Memory.*` or `readMemory`: each read is slow. Anything that needs many
reads, or a search, belongs in the engine as a binding.

**Escape `%` in text you did not write yourself.** `ImGui.text`, `textColored`, `textDisabled`, `textWrapped`,
`bulletText`, `labelText`, `setTooltip`, `setItemTooltip`, `logText` and `treeNode` with a text argument treat it as a
format code: "14% increased" prints garbage, and a stray `%s` reads a bad pointer and can crash the game. Use
`s.replace(/%/g, '%%')`.

## Performance

Everything runs every frame, and the bot's logic mostly runs inside `onDraw`.

- **Read through `POE2Cache`**, never straight from `poe2.getEntities()` in per-frame code. Only `main.js` calls
  `beginFrame()`. A new option that changes what `getEntities` returns must be part of its cache key. The mapper's
  targeted scans (`nameContains`, far and boss queries) call `poe2.getEntities` directly on a throttle; leave them.
  `POE2Cache.getEntities` keeps each query's result for the frame: a repeated query is free, a different one scans.
- **Ask for as little as you need**: `getSharedEntities()` for nearby things, then a distance, a type, `lightweight`.
  `getEntities` returns at most 128 (more with `limit`, on engines that know it): the player, checkpoints, then the
  nearest. `getAllEntities` has no limit and is slow: throttle it.
- **Start the throttle when the scan starts, not when it succeeds.** If it only restarts on success, every failed scan
  runs again on the next frame, and that happens in the biggest packs.
- **Cheap checks first.** Sort, then run line-of-fire down the list until one passes.
- **At most one or two pathfinding calls a second**, never a batch in one frame.
- **`Settings.set` writes the whole file.** Call it when a value changes, never per frame.
- State what a new per-frame cost is, in one line.

## Behaviour

**One thing moves the player at a time.** In the mapper, movement goes through `MI` (`movement_intents.js`) with an
owner token. Nothing else calls the walkers or sends movement. Dodge comes first, then fights, active content,
committed walks, utility and exploring.

**One thing interacts at a time.** The game has a single action slot, and a new pickup or open packet cancels the one
in flight. New code takes `POE2Cache.claimInteraction` before it sends, and respects a claim and `isMovementLocked()`.
Today only `pickit` and `opener` take a claim; the mapper, `entity_actions` and `portal_taker` send without one. Do not
retrofit them unless asked.

**Commit to one target** until it is done, gone or proven unreachable. Do not re-pick the nearest every tick. Blacklist
a target only for time in which this code was really in control: if a dodge or another plugin took over, pause the timer.

**Follow the game's state, not a timer.** Finish on the real signal: the object stops being targetable, the buff
appears, the objective is done. A timeout is only a safety net for a signal that never comes. Remove an old workaround
rather than adding a second one on top.

**No safeguards for failures nobody has seen.** No extra blacklists, retry limits or special cases "just in case": each
one breaks the normal path sooner or later. Add one when a real case needs it.

**Read game data, not the UI.** The UI tree only shows what is revealed, and patches move it around. If there is no
other source, find the element by name or type, not by its position in the tree.

**Look things up by name, not number.** Row numbers move with patches. That covers stat ids (use
`poe2.getStatNames()`: about 30,000 strings, so call it once and keep the array; it is `[]` until the table can be
read. `game_stats.json` is out of date), icons and map ids.

**Expect nothing during loading.** `getLocalPlayer()` is null between areas, and entity lists can be empty for a frame.

**Risky mapper changes sit behind a constant** (`const NAME_ON = true;`) so they can be switched off without a revert.
With it off, the code does exactly what it did before. Do not add a user setting for it unless someone asked for one.

## Plugins

- A new core plugin is one file, an import and its own `try { Plugins.register(...) }` in `main.js`, off by default,
  and a row in the README.
- Windows go in `onDrawUI`, or check `Plugins.isUiVisible()` in `onDraw`. F12 must hide every window.
- Keep plugins for users simple: few settings, plain labels, working defaults. A developer's test plugin stays as it
  is; make a separate plugin for users.
- Mapper modules never import `mapper.js`. They get what they need through their `...Configure()` function.

## Code

**Look in `docs/reuse.md` before writing a helper.** One implementation per concern. Two copies may become a helper,
the third must. A new shared piece gets its row there in the same commit.

**Comments are short** and say why: a limit, a trap, where a value comes from. Not what the next line does. Never
history in code: no dates, no "was X, now Y", no "fixed", no who asked for it. That goes in the commit message. Trim
the comments you touch.

**Take out temporary code.** Mark it `// TEMP` while it is there, and search for `TEMP` before you call the work done.

**Logs** start with a tag (`[Pickit]`), never run every frame, and always report a real problem.

**Keep a change to what was asked.** No renames, reformatting or cleanup on the side.

## Before you commit

1. `node --check` on every changed file, and `node scripts/poe2-scripts/route_policy.test.mjs` for route changes.
2. Read your own diff once, looking for bugs first and duplication second. A fix made after a review is new code: look
   at it again.
3. It was tested in game, by someone who knew what to look for.
4. Say plainly what was tested live, what was only syntax-checked, and what was not seen.

Commit messages: `area: what changed`, for example `pickit: hold fire while an item is being picked up`. The body says
why. Commit and push only when asked.
