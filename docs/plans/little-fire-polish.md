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
