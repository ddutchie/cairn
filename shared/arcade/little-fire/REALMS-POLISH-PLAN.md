# A Little Fire — Realms polish plan

Planning baseline — `d6efef10`, after the first polish pass. This is a production plan. Findings below come from source inspection and simulation tests. The findings describe that baseline.

**Implementation status.** The branch now includes gameplay fixes, art and sound changes using existing assets, return feedback and one playable fork per realm. See DESIGN.md for the choices and docs/arcade-play.md for the review tools. Automated journeys cover both paths and browser inspection includes the forks. Helheim uses boosted health for navigation. The arcade fingerprint covers surface and cavern scenes, so use the dedicated realm tests for the branches.

**Pending sign-off.** Fresh-player comprehension, tuning from real play, listening and haptics checks on a phone, and a complete mesh and failure-shot audit remain open. The Metal build runs on a phone. The sections below retain the original targets.

**What comes next.** Space, foes, bosses and new environment meshes are planned in `REALMS-DEPTH-PLAN.md`, which replaces the place and mesh work in sections 3 and 4.

**Make the player feel the journey in the next night at home.** At dawn they should have a reason to choose one expedition over another. In the realm they should read danger from the landscape, make a decision with their lantern and see its consequences. Back home they should recognize what they brought back even if they skipped the story card.

Keep the small voxel figures, low-poly terrain, dark negative space and single warm flame. Keep the shared daily cave/tree attempt, free camp retreat, persistent posts and safe return on failure. Avoid adding currencies, daily quests or another upgrade screen.

## 1. Fix trust in the controls and the rules

Do these as separate, testable changes before tuning difficulty.

- [x] **Walk where you tap.** In `render.ts → pickWorld`, the realm raycast accepts only dream camp and bridge terrain. The five other maps have their own coordinates. Use the active map's footprint and floor elevation for picking, then apply `RealmSystem.walkable` for movement. Preserve bridge fall rules, closed gates and void misses. Project known floor points through each live camera, tap them back and verify movement on flat ground, a bend and a slope. Repeat on touch with the action button under the thumb.
- [x] **Tell the truth on return.** In `systems/realm.ts`, every successful destination records “heimdall” and `emberOut()` always describes a fading bridge. Record optional destination, cause, actual fuel gained after caps and gift alongside the old outcome. Capture before clearing realm state and finish accounting after applying the reward. Read old saves with neutral wording. Use the same facts for the card, Ratatoskr and dawn gossip. Test a full hearth, a cold failure, a flare, a bargain and a camp refund. Never credit returned lantern fuel twice.
- [x] **Give venting a real cost.** `ventSpark()` floors the meter at four but still attacks at four. Charge six for the full blast, require at least ten and dim the action below that. Check held input and repeated taps. At nine there should be no damage, sound or knockback. At ten one blast should leave four. Verify a player can always vent during a flare.
- [x] **Make a full lantern an informed choice.** Muspelheim accepts 30 and starts a 90-tick failure window immediately. Show projected heat at the arch and offer to return one share before departure. Preserve deliberate full starts. Distinguish the warning from the vent response, which currently share `fire-sputter`. Keep Coal available for arriving below the limit after recovery, as today. Reserve the extra mastery score for zero trip-wide flares using `r.flares`. Test no flare, recovered flare, active flare and already-used Coal.
- [ ] **Verify the physical route.** Walk from the valley to each reward without setting hero coordinates, including the deep cavern entrance to Hel. Record the first point where the camera, prompt or collision disagrees with a visible surface. Cover retreat, dusk lockout, reload, Bound Ember and the night-12 gate. Existing destination tests alone cannot establish this.

## 2. Build one complete journey first

**Start with Muspelheim.** Its reversed fuel rule, six vents, imp chasers and one-use Coal exercise nearly every part of the loop. Keep tuning changes isolated until this journey works.

1. **Choose at dawn.** Let Ratatoskr comment on the actual hearth. A low fire makes Coal attractive. At the arch show “Heat rises here · Coal fills the hearth once” or the repeat reward. Show the fuel left at home and the daily attempt cost before committing. Keep the valley clock paused under the existing rules.
2. **Teach in safety.** At the first vent, cooled black stone curls around an orange seam. Ash lifts before the meter rises faster. Give the player distance to see the seam, step aside and compare the gain rate. Show a six-unit notch when a blast is affordable.
3. **Ask for a choice.** Shape the middle bend into a short hot inside line and a cooler outside shelf. Both rejoin in sight of Surtr. Use the same vent radius for the heated ground, audio and simulation. Keep both paths visible at phone width. Vent early for margin or save the blast to push back a chaser.
4. **Let the player recover.** At the limit the lantern shell opens, the meter contracts over 90 ticks and a chaser approaches. A successful vent snaps it shut and leaves a cooling ring. On failure say “The lantern burst. Vent before the shell opens.” Show the actual loss and next available attempt.
5. **Pay off at home.** Cut from Surtr lifting a coal with tongs to the same bright core settling under the valley logs. Show the actual fuel change. On later visits, show remaining heat as the reward. Keep the effect brief and skippable. In calm mode use a steady glow.
6. **Test the decision.** Compare 10, 20 and 30 starting ember, each with a weak and a nearly full hearth where legal. Record time to first warning, vents used, flares, net home fuel and the player's explanation of their route. If one start always wins, tune exposure and payout before adding enemies.

## 3. Give each place a history and a job

Use three beats per journey — a safe example, a choice under pressure, then a quiet landmark. The player should be able to follow the story from physical evidence alone. The following are proposed edits to the existing locations.

| Place | Evidence in the world | Decision and consequence |
| --- | --- | --- |
| Valley root and dream camp | Repeat the hearth's chipped stone in its reflection. Bind each arch to the same root with local repairs. Ratatoskr turns toward the branch relevant to tonight. | Preview danger, real unlock condition, first or repeat gift and cost at the arch. Keep Hel's entrance below the cavern. Give its absence a clue through a root disappearing into stone. |
| Bifröst and Valhalla | Broken deck fasteners lead to missing spans. A line of repaired posts points to Heimdall. After night 12 open the sightline beyond his gate. | Light a post for shelter and future crossings or carry more home. Show the next gift threshold. Echo the horn at the affected raid and show its bearing. |
| Niflheim | Frozen runoff becomes wet rock near a spring. A snapped sled lies downwind of the first squall. Hvergelmir feeds the same channel. | Follow the longer warm bank or glide across exposed ice. Teach stopping distance before a wraith can latch. Show resin on the logs when its night effect applies. |
| Jötunheim | Footprints dwarf the hero. The same masonry that forms a stair becomes a bench at the Giantess's hall. | Shutter to pass sleepers, open briefly to read a broken edge. Test whether staying shuttered throughout is optimal before adding gaps. Show the Hearthstone extending the actual fire ring and its capacity to 115. |
| Svartalfheim | Ore carts, clinker and worn tracks connect bellows to bars. Chains pull taut before the gate rises. | Put the price and +10 return bonus in view before choosing the twin forges. Show the installed Grate catching sparks on the first mitigated gust or bite. |
| Muspelheim | Match the notch on Surtr's tongs to the mark on the Keeper's hearth iron. Burn tracks trace the hot line. | Use the journey above. A recovered run can still earn Coal. A repeat visit can bank heat without another Coal. |
| Helheim | Carry the cavern's broken timber down through the roots. At Hel's hall the lost bundle sits on the far side of the bargain. | Preview recoverable wood, capped fire gain and the keep option. Make unavailable trades legible. On return place the recovered bundle beside the woodpile. Leave the silence intact. |

**Repeat visits.** Show the current reward before spending the attempt. For permanent gifts already owned, first test a personal best such as a quiet crossing or fewer flares, recorded locally with no new power. If testers still see no reason to return, trial a single night benefit tied to the existing gift. Compare against cave choice and watch for a route that dominates every dawn.

## 4. Mesh and asset pass

The previous pass added branch arches, four keepsakes, model catalogue entries, shared light budgeting, death effects and warm motes. Start from those assets. Use `passes/world-tree.ts`, `passes/realm/*.ts`, `passes/cave/cave.ts` and `../model-viewer/little-fire-catalogue.ts`. Check the existing catalogue first and add missing environment pieces and state variants.

| Asset family | Work to do | Approval check |
| --- | --- | --- |
| Root, altar, camp, doorway, branch decks, arches, stump and keepsakes | Sink supports into terrain, join roots across seams, give the door a sill. Match crystal, stone, grate and coal to their full-size counterparts. | From the play camera, identify each unlocked route in grayscale and distinguish owned from available gifts. |
| Bridge pieces, holes, shards, posts and gates | Give exposed edges thickness and broken undersides. Pin shards to a visible break. Keep intentional voids clean. | Traverse every join in both directions. No false walkable lips, flickering coplanar faces or disappearing rails. |
| Valley, ridge, hall, lava field and descent tiles | Vary large profiles before scatter. Continue strata, drainage, soot and wear across tile boundaries. Seed detail by world position and keep the lane clear. | Inspect three consecutive tiles at each bend with fog and bloom off. No visible repeat stripe, floating debris or collision implied by decorative clutter. |
| Springs, giant warning areas, forges, bars, slag and vents | Ground them with wet rims, compressed earth, sockets, tracks and cooled crust. Animate anticipation, impact and settling from simulation state. | Overlay hazard radii, gate bounds and timing. The last safe position remains readable with effects disabled. |
| Hvergelmir, Giantess's hall, anvil, Surtr's gate, Hel's hall and Heimdall's gate | Give each a readable skyline, human-scale reference and one moving part. Show the destination between obstacles, then frame the host at arrival. | Keep the host visible behind the card and clear of the HUD on the narrowest screen. |
| Hero, lantern, shutter, Ratatoskr, Heimdall, Giantess, Smith, Surtr and Hel | Check hand grips, foot contact, scale and gaze. Give each host one purposeful gesture such as setting down a hammer. Keep lantern light attached through turns. | Review idle, approach, interaction and departure at game scale. No skating, clipping, detached light or obscured face. |
| Snuffers, wraiths, sleepers and fire imps | Separate silhouettes and motion. Fold wings on latch, drag frost behind wraiths, lift a giant's shoulder before impact, leave brief hot footprints behind imps. | Identify threat and attack state without hue or audio. Match hit, death and knockback to the visible body. |

Cache static geometry. Keep thin structural parts intact at distance using existing helpers. Cull small scatter first. Compare normal, depth, shadow and final views at low and high settings. Directional light and local contact shadow should carry the form when bloom is absent.

## 5. Sound and haptics

`soundscape.ts` already selects ambient events by space. Add realm context there and trace it through the desktop and mobile consumers. Audit `foley.ts`, `audio-style.ts`, `feedback.ts` and existing clips before requesting new recordings. Leave the score unchanged.

| Place | Background and foot contact | Information the player needs |
| --- | --- | --- |
| Camp / Bifröst | Familiar log settle fading into air under the deck, wood to hard ringing steps | Post ignition settles into warmth. A directional gust precedes the shove. Gate and horn remain distinct. |
| Niflheim | Filtered wind, snow compression, ice scrape | Spring hiss grows on approach. Wraith latch cuts across it and releases immediately on removal. |
| Jötunheim | Distant breathing, grit under boots | Shutter clicks once. Inhale precedes the raised arm, impact lands with the ring and one heavy haptic. |
| Svartalfheim | Bellows, stone to iron steps | Slag ticks overhead before impact. Chain travel ends with a latch exactly when passage becomes safe. |
| Muspelheim | Dry crust, localized vent roar | Rising shell strain, sharp pressure release and a short cooling tail. Keep the warning audible over chasers. |
| Helheim | Sparse drops receding into soft ash steps | Let the room fall quiet for the choice. Timber lands for wood, coals settle for fire, keep leaves only footsteps. |

- [ ] Crossfade spaces over roughly half a second. Stop old emitters at exit, death, pause and reload. Keep the lantern near the listener and place hazards in the world. Trigger one-shots on state changes, never once per frame.
- [ ] Give warnings priority over footsteps and ambience. Use the existing feedback gate to avoid stacked impacts. Check a warning during combat on a mono phone speaker and headphones. Check muted play, haptics off and calm mode separately.
- [ ] Capture each transition twice in succession. Reject doubled cues, lingering valley wildlife, repeating short loops and any warning whose visual equivalent arrives too late.

## 6. Delivery and sign-off

1. **Baseline and fixes.** Add deterministic route fixtures and regression tests from section 1. Save identical before/after views at entry, first decision, danger, reward and return. Include one failure per realm.
2. **Muspelheim review.** Play the full journey with fresh players. Ask them to predict the cost, identify the safe line and explain the result without coaching. Target four of five correct on each question before spreading the pattern.
3. **Rollout.** Camp and Bifröst first, then Niflheim and Jötunheim for movement, Svartalfheim for timing, Helheim and Valhalla for continuity. Each change includes its meshes, audio events, interactions and home consequence. Update `DESIGN.md` with approved behavior.
4. **Release check.** Run the Little Fire suite, type checks and arcade fingerprint. Confirm which routes the fingerprint exercises. Use the route fixtures for uncovered cases. Regenerate both mobile bundles only after runtime edits and smoke-test the packaged builds.

Use `npm run arcade:play` with `?g=little-fire` and `?g=models`. Check 233×320 touch with cut-out, 320×320 and 440×320 keyboard/pointer. Repeat with low quality and bloom disabled. Compare the same device and seed over three warm runs. Record p95 frame time, hitches over 20 ms, draw calls, vertices and peak lights. Investigate a p95 regression above 5% or any new repeatable hitch at a gate or transition. Verify on physical mobile hardware before sign-off.

**Stop condition.** A player can choose a destination for tonight, read the danger before it lands, recover from a mistake, explain the return and spot its effect at home. Cut decorative work that makes any of those harder.
