# A Little Fire: Realms Improvement & Polish Plan

Every realm in `REALMS-PLAN.md` is now built, rendered in A Little Fire's native voxel + dynamic `LowPoly(..., true)` style, covered by `realm.test.ts` (39 tests), and visually checked in headless WebGL2. This document lists the concrete next-tier improvements for a deeper pass with a larger model.

## Game Feel & Existing Engine Reuse (from inspecting the main game & cavern)

Comparing `passes/realm/*` and `systems/realm.ts` against `passes/cave/cave.ts`, `arrival-camera.ts`, `feedback.ts`, `passes/fx.ts`, and `light-budget.ts` turned up high-leverage upgrades that immediately make the realms feel like the same handcrafted game:

1. **Reuse `light-budget.ts` (`assignShadows`, `budgetLights`, `edgeFade`)**
   - The cavern smoothly fades distant point lights over a margin instead of hard-culling at `±480` and blindly `.slice(0, limit)`.
   - Adopting `budgetLights` + `edgeFade` in Niflheim (hot springs), Svartalfheim (forges), Muspelheim (lava vents), and Bifröst (lit posts) eliminates light pop-in as you walk and guarantees safe mobile light budgets.

2. **Reuse `buildNoLod()` (`m.lod = undefined`) on architectural props**
   - `passes/cave/cave.ts` strips auto-LOD from box-built props so thin pillars, iron gates, and posts never disappear at distance.
   - Apply the same to rune posts, Svartalfheim's barred gates, Hvergelmir's monoliths, Surtr's gate, and Hel's bone pillars.

3. **Reuse `drawSlamRings()` from `passes/fx.ts` in Jötunheim**
   - Replace the 12-box floating ring around waking giants with the game's crisp `drawSlamRings()` shockwave telegraph so giant slams feel identical in weight and clarity to Titan slams.

4. **Reuse `FeedbackGate` haptic & audio event names (`feedback.ts`)**
   - Jötunheim's giant slam currently pushes `"storm-gust"`; push **`"foe-titan-slam"`** instead so players get the real heavy 0.78-intensity bass slam rumble and haptic pattern.
   - Add crisp existing cues on realm actions: `"trade"` / `"boon"` at Hel's bargain and keeper gifts, `"sting-level"` when Svartalfheim's gates open, `"fire-sputter"` when Muspelheim flares or vents sparks.

5. **Add `ArrivalCamera` profile for the World Tree root (`arrival-camera.ts`)**
   - Approaching camps, the hearth, or an open cavern mouth gently zooms and tilts via `arrivalWeight()` in `arrival-camera.ts`.
   - Adding an `openRoot` / `root` profile in `arrival-camera.ts` makes discovering the World Tree on the valley rim feel just as cinematic as finding an open cave mouth.

6. **Bring back death shatter & lantern life**
   - Realm passes currently clear `s.deaths.length = 0;` silently. Trigger a crisp cold-shatter / cinder puff burst (matching `shatterFoe` in `passes/foes.ts`) when snuffers and frost wraiths go down so swatting them feels punchy.
   - Add subtle per-frame flame flicker to every realm's lantern light + rising spark/ember motes when standing in a warm spot (golden embers at lit posts/forges, teal vapor at hot springs).
   - In Jötunheim, draw a tiny closed-iron shutter box around the lantern when `shuttered === true` so the stealth toggle is visually unmistakable on the hero model itself.

7. **Environmental storytelling & set-dressing parity with `cave.ts`**
   - Add lightweight cached LowPoly/voxel scatter props along each realm's corridor margins:
     - **Bifröst:** tiny floating rune shards beside post platforms.
     - **Niflheim:** frozen pine stumps, cracked glacier cairns, ice crystals near springs.
     - **Jötunheim:** mossy boulders, giant footprints along the ridge, stone cairns.
     - **Svartalfheim:** ingot stacks, forge tongs, hanging lanterns along the bronze pillars.
     - **Muspelheim:** jagged basalt spires, glowing obsidian crystals, drifting ash embers.
     - **Helheim:** weathered bone piles, cracked headstones, drifting pale soul-wisps.

## P0 — Gameplay Wiring & True End-to-End Loops

1. **Svartalfheim's Dwarf-forged Grate (`hasGrate`, `GRATE_DAMAGE_MULT = 0.7`)**
   - Currently stored and persisted on `RealmSystem`, and granted by the Master Smith.
   - Wire `sim.realmSystem.hasGrate ? GRATE_DAMAGE_MULT : 1` into surface storm-gust hearth damage and brute/raider fire-bite damage sites in `sim.ts` / `systems/foes.ts` / `systems/clock.ts`.
   - Add a unit test verifying a brute bite and storm gust take 30% less fuel with `hasGrate === true`.

2. **Helheim entry from the cavern's deepest chamber**
   - `realmSystem.enterHelheim()` exists and works cleanly, but needs an actual in-world doorway/altar inside the deepest cavern chamber (Act IV, `day >= 10`) with a contextual button (`DESCEND TO HELHEIM`) so players can enter naturally without a debug call.
   - Add a **real bargain choice** at Hel's Hall: instead of auto-trading 8 ember for +24 lost fire, let the player choose between:
     - Restore a relic/boon lost or unowned (or lost wood from the last cavern fall),
     - Trade ember for hearth fire,
     - Keep all ember and walk back out.

3. **Realms in Valhalla (`inValhalla(day)`)**
   - Heimdall's gate currently updates its card to `"VALHALLA GATE"` after night 12.
   - Consider adding a distinct visual banner/aurora flare over Heimdall's Gate when `inValhalla(day)` is true, plus a dedicated Valhalla boon or direct oath trigger when crossing.
   - Audit `bound-ember` oath balance: currently burns `BURN_DAY` per tick while outside the dream camp and floors at `1` fuel so it can't silently kill the run inside a realm. Verify whether it should also apply `dayChill` and `weatherMult`, and ensure the HUD shows a clear indicator when the home hearth is burning.

## P1 — Mechanics & Hazard Depth Per Realm

1. **Bifröst (`passes/realm/bifrost.ts`, `systems/realm.ts`)**
   - Add subtle broken-plank warning glints or edge dust particles so holes read even earlier under a dim ember.
   - Playtest the trailing behind-the-hero camera on a narrow phone viewport (`233×320`) vs unfolded (`320×320`); verify `hudFrame()` never overlaps the gate lintel or rune post prompt.
   - Add a brief flash-of-light return transition when Heimdall sends the hero home.

2. **Niflheim (`niflheim.ts`, `passes/realm/niflheim.ts`)**
   - Make frost wraiths actually apply the surface **chill** slow debuff on contact/latch (not just ember drain like snuffers).
   - Give rime ice a subtle directional momentum decay (`vx`/`vy` tail) so releasing movement visibly glides to a stop.
   - Add subtle steam mist audio cue / ambient wind bed when entering Stretch 3 (*The Squall*).

3. **Jötunheim (`jotunheim.ts`, `passes/realm/jotunheim.ts`)**
   - Give sleeping giants a subtle wake-direction **vision/light cone** on the ground when `g.turns` is true, so timing your sneak feels super readable.
   - Make the **Dark Causeway** (Stretch 3) have real hazard gaps or side drops that reward briefly opening the shutter (high risk/reward).
   - Consider animating the giant standing up / raising its arm during `giantSlams[g.id] > 0` (either a 2-frame voxel arm rig or subtle tilt/scale squash).

4. **Svartalfheim (`svartalfheim.ts`, `passes/realm/svartalfheim.ts`)**
   - Implement the planned **falling slag** hazard in Halls 2 & 3 (telegraphed orange ground circle, drops molten slag, costs ember if hit).
   - Make **Twin Forges** (Hall 3) offer a meaningfully distinct reward between `GATE FORGE` (cheap, opens gate) and `RUNE FORGE` (expensive, opens gate + grants bonus weapon/score or stokes the hearth stronger on return).
   - Add a gate-opening vertical slide animation so gates visibly rise into the ceiling when their forge is lit.

5. **Muspelheim (`muspelheim.ts`, `passes/realm/muspelheim.ts`)**
   - Spawn **fire giant chasers** (reusing Cinder Titan / voxel Surtr-minion rig) when a flare triggers (`flareTicks > 0`) instead of only flaring to `emberOut()` at 90 ticks.
   - Add a **vent-spark attack**: venting sparks knocks back nearby fire chasers or extinguishes embers in a ring.
   - Make the **Muspel Coal** usable either automatically on return (current) or clearly surfaced in the HUD/story spine as the exact origin of the Keeper's first ember.

6. **Helheim (`helheim.ts`, `passes/realm/helheim.ts`)**
   - Add drifting spectral wisps / pale bone arch silhouettes and a subtle cold heartbeat soundscape.
   - Track `lastFallWood` on the sim so Hel's bargain can literally offer back the exact wood lost in your last cavern fall.

## P2 — Visual Craft & Art Cohesion Pass

1. **Dream Camp Hub (`passes/realm/bifrost.ts`)**
   - Now that all 5 northern branches are built, replace the stub-shaped `getBranchStubMesh()` with distinct **mini-archways per realm** so you can tell which branch leads where *purely by silhouette and colour*:
     - Niflheim: frost-tipped ice-stone arch with faint cyan mist,
     - Jötunheim: rough-hewn mossy granite megalith arch,
     - Svartalfheim: bronze-and-iron forge arch with glowing ember slit,
     - Muspelheim: jagged obsidian arch with molten cracks.
   - Upgrade keepsakes around the reflected hearth from simple glowing boxes to tiny sculpted **voxel keepsakes** (frost crystal, granite hearthstone, iron grate, magma coal).
   - Give **Ratatoskr** a tiny animated tail flick or head-turn toward the hero as they walk past.

2. **Consistent Lighting & Fog Tuning**
   - Check contrast of the hero silhouette on Niflheim's snow and Muspelheim's warm red ash (ensure the hero's cloak/outline always pops cleanly on high- and low-quality presets).
   - Audit dynamic point-light counts on mobile (`gpuOnly ? 16 : 8`): Niflheim (hot springs) and Muspelheim (lava vents) can drop distant lights nicely already; double-check on low-end GPUs.

3. **Voxel Props & Characters Audit**
   - Double-check **Heimdall**, **Surtr**, **Master Smith**, **Giantess**, **Sleeping Giants**, **Hel**, **Ratatoskr**, **Snuffers**, and **Frost Wraiths** in the model viewer (`?g=models`) by registering realm models in `little-fire-catalogue.ts`.
   - Consider splitting `systems/realm.ts` into per-realm sub-modules (`systems/realms/bifrost.ts`, `niflheim.ts`, etc.) once the file grows past ~1,500 lines.

## P3 — Testing, Performance & Shipping

1. **Playtesting & Mobile Bundles**
   - Run `npm run arcade:fingerprint` before and after gameplay-affecting changes.
   - Test every realm at `233×320` (Duo folded), `320×320` (Duo unfolded), and `440×320` (desktop wide) in the arcade harness (`npm run arcade:play`).
   - Run `node scripts/arcade-play/bench.ts` / stress check for each realm to verify frame draw time & triangle counts stay lean on Hermes / mobile.
   - Regenerate mobile GPU & native arcade scripts once the polish pass lands:
     - `node mobile/scripts/gen-native-arcade.js` (and check existing mobile bundle script).
2. **Documentation**
   - Sync `shared/arcade/little-fire/DESIGN.md` with the five new realms, dream camp hub, Ratatoskr, Helheim, and the `bound-ember` oath.
