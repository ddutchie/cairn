# A Little Fire • Apple TV polish

## 1. Camp and first wave
Use the normal gameplay camera. Keep the fire the brightest point. Join the floating tent pole to the roof and frame the doorway with canvas. Give unarmored heroes a class-colored back marking, break up the shared traveler hat silhouette, and carry the imp's ember color onto its back. Let feeding wood land with a thump followed by two irregular sparks. Preserve timing, collision and save data.

## 2. Readability review
Compare all four heroes in starter and forged gear against snow, forest and crypt floors. Check weapon clearance through a full attack. Review the eleven foe rigs in the model viewer and in mixed waves. Prioritize thief versus imp and brute versus titan with glow disabled. Adjust silhouette before increasing bloom. Check windup poses against actual hit timing.

## 3. Materials and sound
Inspect tent, bridge feet, fire stones and runestone bases on sloped terrain. Check for gaps, flickering faces and repeated patterns while moving. Compare quiet camp, rain, cave and crowded combat on TV speakers and surround. Listen for repeated transients, masked warnings and abrupt music transitions. Tune one layer at a time.

## 4. Hardware acceptance
On Living Room Apple TV 4K, compare the same save and graphics preset against main. Orbit camp, trade, feed twice, defend a wave and enter a cave. Check controller prompts and resume. Record frame time and worst hitches during a wave. Keep changes only if silhouettes read at seating distance and performance holds against baseline.

## 5. Enemy voices and movement
Give each of the eleven enemies a distinct sound between attacks. Keep the stalker's growl, the brute's low grunt and the bat's chirp as reference points. Use material sounds for the skeleton, crawler and thief. Keep idle calls quieter than attack warnings and let only one nearby creature call at a time.

In Audio Studio, audition each voice next to its attack cue. On TV, listen from both sides of a mixed pack, approach a lone enemy, then retreat behind a wall. Check that a buried lurker and a collapsed skeleton stay silent and that a windup takes priority over a nearby idle call. Compare stereo and surround at the same volume.

For movement, walk from grass onto a bridge, then cross a cave deck and splash through shallow water. Check step timing against foot contact and listen for identical hits. Review attack recovery and flinches with reduced motion both enabled and disabled.

## Progress checkpoint
On branch `codex/little-fire-polish`, the camp, heroes, NPCs, foliage, original runestone carvings, spatial ambience, enemy voices and footstep passes are in place. Run `node scripts/little-fire-sheets.mjs` for review sheets and `npm run audio:studio` for sound previews. Commit each tested step separately and refresh the Apple TV bundle with `node mobile/scripts/gen-native-arcade.js` before building for Living Room.

Enemy decisions run through `systems/foes.ts` and per-kind brains in `foes/`. Bats have explicit flight phases. Other behaviors use timers and ordered hooks. The movement and impact passes now plant feet on windup and vary recoil without changing AI timing. Next review death motion and verify chase, windup, strike, interruption and recovery in mixed waves. Check the live game on TV before judging animation, surround balance or frame time.

## Twelve-day review · 12 December 2026

Reviewed through `d62b1967`. The signed Release was installed on the Living Room Apple TV. The observations below come from the simulation and software renderer. Controller feel, TV contrast, Metal effects, frame pacing and surround playback still need a hands-on pass.

### Reproduce

- Run `npm run arcade:sim -- --standalone --run 12 all 5` for all four heroes across seeds 1–5. Each run carries its supplies, equipment and camp upgrades until defeat or the dawn after night 12.
- Run `npm run arcade:sim -- --standalone --run 12 all 2 clear` to add a day-two cave attempt. The fixture skips travel to the entrance and selects the first reward.
- Run `node scripts/little-fire-sheets.mjs tmp/little-fire-sheets --campaign` to capture 36 frames from a continuous Warden run on seed 1. Open `act-1.png` through `act-4.png`. Rows follow the days. Columns show daylight, dusk and night. The captures omit the HUD and screen overlays and sample camera and weather motion intermittently.

### Pacing

The standard bot completed 11 of 20 runs. All nine losses came from fire depletion on boss nights. The totals matched a rerun of the earlier `7bb59c6f` gameplay with the same review tools, although individual seeds and loss nights changed. Repeating the runs after the fire prompt and overcast lighting fixes yielded identical reports to the initial standalone review.

| Hero | Clears out of five | Lost on nights | Interpretation |
| --- | --- | --- | --- |
| Ranger | 1 | 6, 9, 9, 9 | Test the Guardian's approach while moving back to camp. |
| Mystic | 0 | 6, 6, 9, 12, 12 | Check how clearly the player can see attackers at the fire while casting. |
| Warden | 5 | None | The close guard works well. One night-nine run fell to 34 of 170 HP. |
| Keeper | 5 | None | Check whether the twin bosses remain legible in a dense pack. |

The following counts include every hero. A failed campaign contributes no later nights. Median kills exclude the Keeper because its doubled wave budget changes the comparison.

| Day | Weather | Reached dawn / attempted | Median kills | Review note |
| --- | --- | --- | --- | --- |
| 1 | Clear | 20/20 | 10 | The first dusk gives a clear change from gathering to defending. |
| 2 | Breeze | 20/20 | 12 | The river crossing and first excursion still leave room to prepare. |
| 3 | Mist | 20/20 | 16 | First Titan. Check the warning against mist and torch bloom on TV. |
| 4 | Ash | 20/20 | 15 | A short lull. Ash and mist look similar in still frames without falling particles. |
| 5 | Squall | 20/20 | 17 | The first camp raid competes with the return to the hearth. |
| 6 | Storm | 17/20 | 22 | First losses. The giant can obscure the fire from the normal camera. |
| 7 | Mist | 17/17 | 21.5 | Softer lighting after the giant, with little drop in enemy volume. |
| 8 | Storm | 17/17 | 21 | A useful test of the windbreak and fuel warnings before night nine. |
| 9 | Storm | 13/17 | 26 | Four losses. Eight surviving runs reached dawn with a boss still alive. |
| 10 | Snow | 13/13 | 22 | Snow makes the act change clear and the warm camp easy to locate. |
| 11 | Snow | 13/13 | 24.5 | The repeat weather puts more weight on the higher enemy pressure. |
| 12 | Blizzard | 11/13 | 31.5 | Up to six simultaneous attackers within 26 units of the hearth among the three standard heroes. |

In a separate experiment, changing only the bot's guard radius from 30 to 14 raised Ranger clears to 3/5 and Mystic clears to 2/5. These are strategy-sensitive samples. Keep combat values unchanged pending player testing. In eight extra day-two cave attempts, five reached a reward and three ended in defeat. The Ranger lost both attempts. No cave attempt timed out.

### Changes and next checks

- Fixed the isolated dusk fixture's missing weather and snow. Boss reports now use actual health so the dawn shatter cannot count as a kill. Added the Keeper and standalone seeds to the lab.
- Corrected the controller prompt to show one wood spent. A full fire or a top-up that rounds to zero keeps the wood and awards no score. Direct feeding now respects the same distance and Cold Hearth checks as the prompt.
- Cooled storm and snow horizons and softened direct daylight under thick clouds. Kept night colours intact.
- **First TV priority** — play Ranger or Mystic on nights 6 and 9. Check whether attackers at the fire remain visible behind the boss, whether the low-fuel cue arrives in time, and whether the player can tell which interaction the clickpad will trigger. Consider a directional hearth warning only if those cues are hard to follow.
- **Second TV priority** — compare dusk and night on days 10–12. Check snow glare, lightning, frame pacing and whether attack sounds carry above the blizzard. Compare the Keeper's two boss warnings against the ordinary finale.

## Next polish pass — player awareness and game feel

HUD changes implemented on `codex/little-fire-polish`. The latest signed Release is recorded below. Physical playtesting is pending. Keep combat tuning unchanged while evaluating these cues.

1. **Campfire under attack.** Check existing cues with the fire behind the camera on nights 6 and 9. If the direction is unclear, prototype a brief directional marker that follows the camera, groups repeated hits and clears when the threat ends.
2. **Low fuel during combat.** Check whether the player can tell when to return, whether they have wood and which action is available. Distinguish fuel loss from incoming damage. Avoid repeated alerts at the threshold and clear the warning after refuelling.
3. **Boss visibility.** Check the giant, guardian and twin Titans against crowded scenes. Keep the hearth, smaller attackers and attack warnings readable through overlapping silhouettes, bright effects and snow.
4. **Apple TV controls and HUD.** Check clickpad prompts against the action actually triggered, controller feedback, safe areas and readability from the couch. Verify calm mode and check that warnings remain understandable with audio muted.

Commit each verified step separately. Regenerate the tracked native bundle with `node mobile/scripts/gen-native-arcade.js` for runtime changes. Run `npm run type-check:all`, relevant game tests and the campaign checks above. Build and install the signed tvOS Release on the Living Room Apple TV. Record physical checks separately from simulation and software captures. Preserve the original read and unread runes.

### Awareness checkpoint and next pass

- `d24aebb5` gives actual campfire strikes one backed, camera-relative compass label for 60 simulation ticks. Further hits refresh it independently of invulnerability.
- `da77f3d2` uses that same space for low fuel below 25. Recovery advice accounts for wood, distance, Cold Hearth and interaction priority. Hits take precedence.
- `41ebf60f` splits the boss bar for twins and keeps attack warnings on named guardians. `ae987ebd` suppresses interaction pulses in calm mode and tests remote clickpad and gamepad X at the hearth.
- All type checks passed, 365 tests passed and one skipped. The 20 automated campaign reports matched the prior baseline byte for byte. Native bundle verified and installed. Still check crowd occlusion, snow contrast, overscan and readability from the couch on hardware, including muted play.

### Five-pass checkpoint · December 12

1. `4813ea6e` shares a prioritized vibration gate between native Apple controllers and mobile device haptics. The hearth has a distinct sound and two taps. Damage to the player has one firm pulse. Mute and vibration are independent. Remote play keeps HUD and audio.
2. `aebb7fdd` weights visual recoil, fades contact light and coalesces cleaves. Guarded bone piles show BLOCKED. Damage, knockback distance and attack timing are unchanged.
3. `872eb7fb` places backed warnings above nearby attacks and raises the giant's bar. Check overlapping alerts from the couch.
4. `7ed47b4a` cycles native enemy calls, fades ambient loops and ducks weather near threats. The leaf effect fits the one-second limit. The hearth alarm measured −24 LUFS. The offline audio harness ran in stereo, 5.1, 7.1 and 5.1.2.
5. `b1361881` adds the reusable `--hud` sheet. `c7392ae2` enlarges wide controller prompts and settings text, fits landscape settings rows and prioritizes feeding a critically low fire before windbreak construction. Signed Release verified and installed on Living Room Apple TV.

Desktop and mobile type checks passed. Game, model viewer and pixel suites passed 542 tests with one skipped. Both checked-in bundles passed generation checks. The 20 standalone campaign reports matched the prior results exactly. Eight cave attempts gave five rewards and three defeats. In a 360-frame Node JIT night 8 software stress check at 640 × 360, the first draw took 130 ms. After 30 frames draw p95 was 4.89 ms and the maximum was 7.04 ms. These timings exclude TV hardware, Metal and display costs.

**Next physical review** — play Ranger or Mystic on nights 6 and 9, then Keeper in the blizzard. Compare muted and unmuted, confirm hero versus hearth feedback, turn vibration off and relaunch, disconnect the pad mid-play and try the remote. Check cold-start hitching, couch readability, safe areas and the positional mix. On mobile, verify the toolbar switch and pause during a double tap on both Metal and WebGL. Device haptics and physical frame pacing remain unverified. Regenerate both native and mobile WebGL bundles with runtime changes.

## Attract mode and ranged autopilot

The idle demo uses a separate seeded world with live movement and combat. Dusk and night scenes use the upgraded test fixture. Hero choices come from the title roster, including Keeper only after Valhalla. Capture with `node scripts/little-fire-sheets.mjs tmp/little-fire-sheets --attract`.

Standalone seeds 1–10 through night 12 gave Mystic 6 clears (previously 1), Ranger 9 (previously 4), Warden 10 and Keeper 10. Only the bot changed. Ranged heroes guard closer and invest in wood capacity. Healthy Mystics hold their position for splash damage. Repeat with `npm run arcade:sim -- --standalone --run 12 all 10`.

Signed Release installed on Living Room Apple TV. Type checks and bundle checks passed, 548 tests passed and one skipped. Next physical check: leave class selection idle for a full rotation, wake with Menu, gamepad and remote separately, confirm the highlighted hero and Continue save, and check for stutters at world changes. Verify touch on a phone.
