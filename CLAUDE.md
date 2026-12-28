# Dig Deep: notes for working on this repo

Motherload-style mining game. Phaser 4.2 + TypeScript + Vite, deployed to GitHub Pages by `.github/workflows/deploy.yml` on every push to `main` (live at https://hamishcundy.github.io/dig-deep/). Public repo: commits use the owner's GitHub noreply address from the repo-local git config, never a personal email or hostname.

## How the owner wants work done

- **Design first, then wait for a go.** Show a scope and get approval before building a feature.
- **Visual changes get a rendered mockup,** not a prose description. Check the mockup renders well yourself before showing it.
- **Research Motherload first** when a feature exists there (earthquakes, boss, items). Follow its approach unless it clashes with this game, and say where you changed it.
- **Weigh options and check the numbers against `src/config.ts` before proposing.** Push back on ideas, including the owner's, when the numbers say so. Never change tuning (prices, rates, thresholds) without offering options first.
- **Every update players would notice** gets a new entry, with the next id, at the top of `RELEASES` in `src/changelog.ts`. That drives the What's New panel.
- Plain, short UI copy.

## Map of the code

- `src/config.ts`: every tuning number (physics, fuel, upgrades, ores, items, earthquakes, Gorlab, sky).
- `src/world/`: `World` (cells, generation, Gorlab's cavern, earthquakes, sky islands) and `tiles` (tile ids; **ids are stored in saves, so never renumber them**).
- `src/pod/Pod.ts`: movement, drilling (down, sideways, and up on sky blocks), bounce clouds.
- `src/game/`: `PodStats` (money, cargo, upgrades, items, shattering), `save.ts` (the surface snapshot, rolled back on death), `spot.ts` (where the player left off between stops), `backup.ts` (kept copies and backup files), `progress.ts` (per-world state that survives death: Gorlab's wounds, sky open, totals).
- `src/boss/Gorlab.ts` + `src/scenes/GorlabView.ts` / `gorlabArt.ts`: the boss at 600 m.
- `src/boss/Guams.ts` + `guamsShape.ts` (pose geometry shared by art and hit boxes) + `guamsLines.ts` (his lines and the weak-spot tips), `src/scenes/GuamsView.ts` / `guamsArt.ts`: the dragon on his hoard at the top of the sky. His lair is built into the top rows by `World.buildLair`, and stamped onto saves without the `lair` flag.
- `src/scenes/SkyEffects.ts`: blast-cloud fuses and chains, crumbling clouds, loose ore.
- `src/scenes/terrainArt.ts`: the whole tileset drawn in code (dirt bands, ore grains, rocks, cloud styles).
- `src/scenes/SpaceScene.ts`: the space level. It runs while `GameScene` sleeps and shares its stats, progress and save (`GameScene.space` is set while the pod is up there). `src/scenes/Level.ts` is what the interface calls on either scene.
- `src/space/`: `config.ts` (all space tuning except upgrades, items and ore prices), `Field` (the 250 × 250 cells, belts, station, regrowth, and its save format), `SpacePod` (zero-gravity flight and drilling, no Phaser), `Hazards` (meteoroids, solar flares and gravity wells, no Phaser) drawn by `HazardView`, other views and art.
- `src/boss/Grob.ts` (no Phaser) + `grobLines.ts`, `src/scenes/GrobView.ts` / `grobArt.ts`: the machine cube in deep space, tuned by `GROB` in `src/space/config.ts`. His hull is an overlay on the field (`Field.overlay`), so the pod drills it like rock but saves never hold it. Once beaten, `Field.addWreck` puts his wreck in the field, once.
- **Boss fights:** once the pod is in with an awake boss and has dynamite, the way out shuts (`Fight` in both scenes, drawn by `LockView`; on Earth the wall is `World.seal`, never in `cells`). It opens when the dynamite runs out, since the fight can't be won then. Losing the pod puts the boss's wounds back to what they were when the fight began, and the player can try again from there. Getting out alive keeps the wounds.
- **Boss damage:** about four hits destroy the best pod possible by then (hull 45 at Gorlab, 80 at Guams and Grob). The shield upgrade doesn't stop Grob, and one repair kit works per fight (`KITS_PER_FIGHT`): without those two limits a maxed pod can't lose.
- **Item slots:** `PodStats.items` is a flat list, as saved. `itemStacks` groups it into slots by `ITEMS[key].stack`.
- `src/ui/BossBar.ts`: the bar for a boss's remaining hits (only Grob uses it).
- `src/ui/`: HUD, panels, item bar. Buttons use `onTap` (`src/ui/tap.ts`), which needs press and release on the button: a finger lifted off the joystick must never press one.
- `src/audio/sound.ts`: all sound, synthesised with Web Audio.
- `public/sw.js` + `src/pwa.ts`: offline cache and home-screen install.
- `src/analytics.ts`: anonymous play stats to PostHog (see Analytics below).

## Saves

- `digdeep-save` (surface snapshot, version 1), `digdeep-progress` (per seed), `digdeep-muted`, `digdeep-seen` (What's New).
- `digdeep-spot` is where the player left off between stops, written when the game is hidden, closed or paused, in the save's own format. It holds a hash of the save it belongs to and is ignored if that doesn't match, so it can never replace the save. Mid-fight it holds the start of the fight.
- `src/game/backup.ts` keeps copies as raw stored strings: `digdeep-lastgood` (made each time a save loads fine) and `digdeep-previous` (the game replaced by New game or a loaded backup). `digdeep-backup-at` is when a backup file was last saved. Replace the current game only through `replaceGame`, which keeps the old one.
- A save that won't open is never written over: `loadSave` returns `'failed'`, `stopSaving()` turns off all save and progress writes until the page reloads, and the player sees "Save didn't load".
- `space` and `inSpace` in the save hold the asteroid field and whether the last stop was the station. Both are missing until the first flight. Damaged field data makes the whole save count as failed, so it's kept.
- `?seed=123` ignores the save and saves nothing (progress still loads for that seed).

## Analytics

- `src/analytics.ts` sends anonymous play stats to PostHog (US) over its `/batch/` HTTP API, with no SDK. Players turn it off from the pause menu (`Share stats`); Global Privacy Control starts it off.
- No location: the PostHog project discards IP addresses, and every event sets `$geoip_disable` because discarding the IP alone still stores the player's city.
- The project key (`phc_…`) in `KEY` is public by design: it can only send events. **Never commit a personal key (`phx_…`) or a project secret key (`phs_…`).**
- Only the live host sends. Dev builds log `[stats]` events to the console. To check a local `npm run build && npm run preview`, set `localStorage['digdeep-stats-force'] = '1'` (events are tagged `tester`). `?tester` tags a device's play as the owner's or a tester's; `?tester=0` clears it.
- localStorage: `digdeep-player` (random id), `digdeep-stats-off`, `digdeep-tester`, `digdeep-events` (unsent queue), `digdeep-stats-marks` (depth and height milestones sent, per world).
- Events: `session_start`, `session_end` (tab hidden: the quit point), `depth_reached` / `height_reached` (every 50 m, once per world), `trip_end`, `death`, `upgrade_bought`, `item_bought`, `item_used`, `gorlab_woke`, `gorlab_hit`, `gorlab_defeated`, `guams_woke`, `guams_hit`, `guams_defeated`, `space_launch`, `grob_woke`, `grob_hit`, `grob_defeated`, `boss_retry`, `new_game`. `session_start`, `trip_end`, `session_end` and `new_game` also set the player's save state on their PostHog person.
- `session_start` has `mid_trip: true` when the player carried on from where they left off.
- In space, events carry `space: true` and `area` (`Station` or the belt's name) instead of `metres`, and `trip_end` and `death` carry `trip_furthest_m`. A world from a link, or the stand-in shown when a save won't open, never sets save state.
- New events: add a `track()` call. Keep it to moments that matter, and never send names, free text or the world cells.

## Backward compatibility: players' saves must survive every update

The game has loyal players with long-running saves. Every update must load their existing save and give them the new content without breaking it or losing progress. A save that can't load is kept and the player is told, but **they can't play that game until a fix ships**, so a mistake here still locks people out.

- **Never bump `VERSION` in `save.ts`.** `parseSave` refuses any other version, which locks every player out of their save and their backup files. Add fields instead.
- **New fields get defaults on load** (`?? 0`, merge over `new PodStats()`), the way `deepest`, `levels`, `items` and the sky ore cargo are handled. Never assume a field exists.
- **Never renumber or reuse tile ids or ore order.** Cells and cargo are stored by index. Add new tiles and ores at the end.
- **Space cells** are stored by id too (`Cell` in `src/space/Field.ts`: low 5 bits the kind, next 2 the belt), and asteroids by position. `reserved` in each field marks the gravity wells and Grob's place, which is why he could be added to fields already in play. The station is stamped onto every field on load.
- **World layout:** the column count can't change. Rows can only be added, and loading lines old cells up with the bottom of the world (see `GameScene.create`). If the cell count doesn't fit, the save won't open, so test any layout change against an old save.
- **New world features in old worlds:** a saved world keeps its saved cells, so anything generated into the world (like Gorlab's cavern, `carveCavern`) has to be stamped onto loaded saves too, or old players never see it.
- **Removed items or upgrades:** loading filters out unknown keys. Removing one takes it from players: decide what they get back.
- **Test every save-touching change** by loading a save written by the live build (copy `digdeep-save` and `digdeep-progress` from the live site's localStorage) and checking money, upgrades, items, cargo and the dug world all survive.

## Testing in the Claude browser pane

- The pane is usually hidden, so requestAnimationFrame stops. Load with `?timer`, then call `game.loop.sleep()` and drive frames with `game.step(t, 16.7)`. `window.game` exists in dev only. Remove the auto-pause with `game.events.off('hidden')`.
- Pane screenshots go stale. Use `game.renderer.snapshot()` (call it, then step one frame), and POST the image to a small local receiver to view it. Recreate the receiver script in the scratchpad if it's gone.
- At desktop widths the pane has no touch input: use `MouseEvent`s on the canvas. Phone emulation (width under 768) uses touch, and touches need `pageX`/`pageY`.
- Don't stub `Math.random` around game code: Phaser names text textures with it and breaks.
- After hot reload, import a module through its `?t=` URL (from `performance.getEntriesByType('resource')`) to get the app's instance.
- The pane can't run service workers: test offline play with headless Chrome over CDP (`--remote-debugging-port`, `Network.emulateNetworkConditions`).
- Sound can't be heard in the pane: render it with an `OfflineAudioContext`.
- `?space` starts beside the rocket with Guams beaten and a well-equipped pod, and saves nothing. `?space=grob` starts beside Grob with five dynamite, and goes back there with the same kit after losing a pod. For a phone on the same Wi-Fi, use the Mac's address.
- Gorlab and the sky need `digdeep-progress` set (`gorlabDefeated: true`) for a seed. Guams' state is in the same key (`guamsStirs`, `guamsAwake`, `guamsHits`, `guamsDefeated`), and Grob's (`grobFound`, `grobHits`, `grobDefeated`). Leaving a page can write its own progress over a value you just set: also set it on the running scene (`game.scene.getScene('game').progress`) before reloading.
- Tweens time themselves with the real clock, so when stepping frames by hand, fades and tweens barely move. Check them with the loop running in real time.
- Installed on an iPhone, the page starts at full screen height, then shrinks under the status bar, and turning the phone back upright leaves it scrolled. `main.ts` corrects both each frame. Safari doesn't do this, so test layout changes from a home-screen icon in the iOS simulator too.
