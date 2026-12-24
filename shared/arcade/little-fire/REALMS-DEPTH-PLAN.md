# A Little Fire: realms depth plan

Planned 2026-12-23 against `af4acc5d`. Phases 0 to 2 are built. On 2026-12-23 the stop after phase 2 was lifted: all phases run on, one commit each.

`REALMS-POLISH-PLAN.md` fixed trust, feedback and accounting. This plan covers what it left alone: the realms are still short, flat corridors with almost nothing to fight. More decoration will not close that gap. The realms need the caves' space, foes and climaxes.

## What we measured

Scripted runs with the Warden: `realm-playthrough.ts` for the realms, `caveBotStep` for two cave layouts.

| Place | Travel time | Foes met | Kinds | HP lost | Ember, start to end |
|---|---|---|---|---|---|
| Bifröst | 19 s | 7 | 1 | 0 | 30 → 26–28 |
| Niflheim | 10–12 s | 5 | 1 | 0 | 30 → 26–27 |
| Jötunheim (shuttered) | 14–15 s | 0 | 0 | 0 | 30 → 28 |
| Svartalfheim | 12 s | 0 | 0 | 0 | 30 → 15–18, all forge costs |
| Muspelheim | 12–13 s | 0 | 0 | 0 | 10 → 22–25, never flared |
| Helheim, after the cave | 8 s | 0 | 0 | 0 | 20 → 18 |
| **Cave** | **103–109 s** | **38–41** | **8 and a boss** | **170–610** | n/a |

The bot is efficient and had 5,000 HP in the cave, so read these as proportions. A person will be slower in both.

Three conclusions:

1. **The ember rule never gets to work.** At 0.25 a second, a full lantern lasts two minutes. The trip takes about 14 seconds. Taking 10, 20 or 30, sheltering, shuttering and venting are all decisions about a cost the player hardly pays.
2. **Nothing in a realm can hurt the hero.** Every realm foe is spawned with `damage: 0`, and three realms have no foes at all.
3. **The forks cannot carry it.** Each one is a few seconds of a narrower ribbon.

## Why the caves feel better

| | Caves | Realms |
|---|---|---|
| Space | 7–9 rooms, side wings, loops, overpasses | One lane about 112 units wide, one fork |
| Height | Over 100 units of descent, basins, terraces, balconies, a shaft | Flat, or one gentle wave along the path |
| Foes | Shared foe loop, eight kinds, ambushes, waves, nests | Snuffers and wraiths share one chase; one imp per flare |
| Hazards | Darts, spikes, boulders, blades, collapsing floors | One hazard repeated per realm |
| Climax | A boss with five attack shapes and a second phase | Walk up to a still figure and get a card |
| Reward | Gear cache, relic choice, side rooms | One gift, then leftover ember on repeat visits |
| Variety | New layout each day | Same layout every visit |

What the captured frames show, weakest first:

- **Helheim.** Dark floor, a few posts, a hall. Black fog hides an empty place instead of a frightening one.
- **Svartalfheim.** Two rows of identical pillars. All four forges look alike, and nothing suggests a working dwarf city.
- **Jötunheim.** The giants look barely larger than the hero. This realm depends on scale and has none.
- **Muspelheim.** Strong colour, but path, lava, vents and Surtr all sit in the same orange. Surtr is a small still figure.
- **Niflheim.** The best mood of the ground realms. The springs read well; the route between them is plain.
- **Bifröst.** Already has an identity. It needs stakes and a finale. Keep its shape.

## Faults fixed first (phase 0)

Fixed 2026-12-23. Each item describes the fault as it was.

- [x] **Shots are invisible in five realms.** Only `passes/realm/bifrost.ts` draws `s.projectiles`, so Ranger and Mystic attacks cannot be seen elsewhere.
- [x] **Muspelheim's imp is only a torso.** It draws `fr.kit.parts[0].mesh` and skips the head, arms, legs and animation. Use `evaluateFoe` and `drawMovingRig`, as the surface and cave passes do.
- [x] **No health bars or shockwaves in any realm.** Reuse `drawEnemyHealthBars` and the shared effects.
- [x] **Death in a realm would end the run.** `endRun` only redirects to a fall when `sim.cave` is set. Nothing can trigger this today. Fix it before any realm foe deals damage.
- [x] **Knockdowns do not slide.** `stepRealmHero` returns early and ignores the knock velocity.
- [x] **The fingerprint does not run realms.** `npm run arcade:realms` now prints the measurements and two hashes per realm.

## The approach

**Rebuild the five ground realms as rooms on the cave's tile engine. Keep the Bifröst as a bridge.** (Phase 7 moved the bridge onto the same tiles.)

A cave is a map of 12-unit tiles with heights. Walking, foe routes, line of sight, traps, relief and terrain meshes all read from it. A realm that supplies the same map inherits all of them.

| Option | Verdict |
|---|---|
| Add props and foes to the current ribbons | Cheapest, but still flat and one lane wide. Foes have no room to flank and the hero has none to dodge |
| Use the cave generator with new colours | Quick depth, but realms become caves with a tint |
| **Authored rooms on cave tiles, seeded contents** | **Chosen.** Each realm keeps a designed journey; foes, traps and side rooms vary by day |

### Rules every realm follows

- **Length:** 60–90 seconds for a player who knows the way, about 45 for Helheim.
- **Shape:** arrival, lesson, first fight, a choice with an optional side room, a set piece, then the keeper.
- **Two pressures.** The ember is still the clock and the light. Foe blows now cost HP. At zero of either, the hero wakes by the hearth and loses the ember taken. A trip still never ends the run.
- **Fighting feeds the lantern.** Kills drop cinders worth about 1 ember, capped per room so farming does not pay. In Muspelheim they add heat, so fighting there is a risk.
- **The realm's rule is part of the fight.** If a boss would work unchanged in a cave, redesign it.
- **Early exit.** Allow retreat at the entry room, and keep the day's single expedition.

At these lengths the existing numbers start to matter. A 75-second trip burns about 19 ember. Niflheim burns about 37, more than the lantern holds, so springs become necessary. Muspelheim goes from 10 to overflowing in about 36 seconds, so every run has to vent.

## Realm by realm

New foes are entries in `foes/`, with rigs, tells, sounds and tests like the rest.

### 1. Svartalfheim, the working city (pilot)

- **Fantasy:** wake a dead foundry room by room.
- **Rooms:** cart tunnel → Hall of Iron → bellows shaft with catwalks → twin forges on two levels → foundry floor → the Smith.
- **Rule in play:** lighting a forge powers its room. Bridges lower, hammers start and molten channels fill. More light also means more hazards.
- **Foes:** **forge husks**, armoured until lured across a hot grate; **spark bats** that swarm lit forges; spitters on the catwalks.
- **Hazards:** drop hammers on a steady beat, plus existing blades, darts and collapsing floors.
- **Climax: the Unfinished**, an iron giant on the casting floor. Its plates only soften over a lit channel. The hero chooses which channel to spend ember on.
- **Meshes:** buttressed walls, rails and ore carts, gears, chains, crucibles, channels, anvils, four distinct forges. A cold and a lit state for every hall.
- **Side room:** a sealed vault that costs ember to open and holds the gear cache.

### 2. Muspelheim, the rising fire

- **Fantasy:** cross a land that is melting under you.
- **Rooms:** ash shore → vent field → obsidian terraces over a lava lake → sinking causeway → Surtr's court.
- **Rule in play:** heat rises, and venting is both the release and the best weapon. Lava rises and falls on a visible cycle, covering the low route.
- **Foes:** **fire imps** with full rigs; **magma crawlers** climbing out of the lake; **cinder brutes** that explode when killed close by.
- **Climax: Surtr's test.** He stands waist-deep behind the court, many times the hero's height, and sweeps his sword across it. Survive three sweeps and vent into the blade when it sticks. He is tested, never killed.
- **Meshes:** split basalt columns, cooled crust, lava falls, a burnt ship, giant bones. Give the path a cool blue-grey so orange always means heat.
- **Side room:** an ember shrine on the low route, reachable only when the lava is down.

### 3. Jötunheim, among giants

- **Fantasy:** be tiny.
- **Rooms:** footprint valley → the sleeper's camp → under the giant's table → cliff stair → the long causeway → the Giantess's hall.
- **Rule in play:** light wakes giants and a shutter hides the hero. Noise now counts too: fighting beside a sleeper stirs him.
- **Scale:** sleepers become terrain, 8–10 times the hero's height. Climb over an arm, pass under a beard, time a crossing to a breath.
- **Foes:** **wargs** that hunt by light, so shuttering loses them; crows that raise an alarm unless hit first.
- **Climax: the chase.** The last sleeper always wakes. Run the causeway as hands slam down and break it, with the lantern open to see or shuttered to be missed.
- **Meshes:** giant cup, boots, axe used as a bridge, bone pile, fur, door and hearth. Sleepers get separate chest, arm and head parts so they breathe.
- **Side room:** the pocket of a sleeping giant.

### 4. Niflheim, the drowned ice

- **Fantasy:** follow warmth across a lake that wants to swallow you.
- **Rooms:** rime shore → frozen falls → open lake → glacier crevasse → the squall → Hvergelmir.
- **Rule in play:** cold drains twice as fast. Thin ice cracks underfoot, and lingering near a spring softens the ice around it.
- **Foes:** **frost wraiths** that circle and dive; **ice thralls** frozen until the lantern's warmth reaches them; snow lurkers under the drifts.
- **Climax: Níðhöggr's brood**, a serpent striking from three pools at Hvergelmir. Bubbles show the next pool. Stand on thin ice so its strike traps its own head.
- **Meshes:** frozen waterfall, trapped longship, blue crevasse walls, layered ice with shapes beneath, steam and wet rims at springs.
- **Side room:** a hold inside the frozen ship.

### 5. Helheim, the ones you left

- **Fantasy:** a quiet place that knows what you lost.
- **Rooms:** root stair → field of cairns → river of blades with a ferry → the hall.
- **Rule in play:** the dead rise only outside the light and freeze within it. The lantern is a leash, and a low ember lets them closer.
- **Foes:** **draugr** built on the bone dancer rig. One carries the hero's lost pack and wears an ashen copy of their outfit. Few foes, long silences.
- **Climax: Garmr**, a chained hound at Hel's door. He lunges to the length of his chain. Beat him, or give up ember and be let past.
- **Meshes:** great roots breaking the ceiling, cairns with small belongings, shield walls, a ship of nails, one cold light in the distance to walk towards.
- **Bargain:** the existing three choices, with the pact decided by whether the hero recovered the pack.

### 6. Bifröst, stakes and a finale

- Keep the light rule, the posts and the wind fork. The ribbon itself went: the bridge is built on tiles like the other five, so fights, routes and gates come from the shared code. Only the dream camp keeps the old free ground.
- Widen three post platforms into small arenas so fights have room.
- Give snuffers their own kind and rig, and let groups try to put out a lit post.
- **Climax: the Great Snuffer** on the last platform before Heimdall. It drinks the light, so the arena shrinks. Relight two posts to burn it open.
- Add a broken span with moving shards, and a sky that shows Asgard growing nearer.

## Rewards

- **Side room:** the existing gear cache offer, sharing the cave's one claim a day.
- **Repeat visits:** a second full clear raises the permanent gift once, as relics have a level II. Hearthstone adds 15, then 25, to the hearth's cap; the Grate takes 30%, then 40%. Niflheim's resin, the horn and Muspelheim's heat already pay each visit.
- **Skipping the climax** still allows a safe return with leftover ember, but no gift.
- No new currency and no new upgrade screen.

## Art rules

- **Three depths in each frame:** detail near the hero, a readable play space, and a silhouette landmark behind it.
- **One reserved danger colour per realm,** used for nothing decorative.
- **A kit for each realm:** two floor materials, a wall set, a transition piece, 8–10 props, two large landmarks and one moving background element. Every prop belongs to the story of its room.
- **Keepers get rigs,** an idle, one gesture and eye contact. All of them are single still meshes today.
- Catalogue every new mesh in the model viewer and approve it there before placing it.

## Build order

Each phase is its own PR with before and after captures.

| Phase | Work | Size | Done when |
|---|---|---|---|
| 0. Faults and baseline (done) | The list above, a committed measuring script, realm hashes | S | All classes' attacks are visible; hashes are stable |
| 1. Stage engine (done) | Let the cave's walking, routing, sight, traps and terrain read a shared `stage` | L | A grey-box room has a working fight; cave hashes are unchanged |
| 2. Svartalfheim pilot (done) | Grey box, then foes, boss, art, sound | L | Passes the review below |
| 3. Muspelheim (done) | First open-air realm; rising lava | L | Same review |
| 4. Jötunheim (done) | Giant-scale terrain, stealth, chase | L | Same review |
| 5. Niflheim (done) | Breaking ice, serpent | M | Same review |
| 6. Helheim (done) | Light-frozen dead, Garmr | M | Same review, entered through a real cave run |
| 7. Bifröst (done) | Arenas, Great Snuffer | M | Same review |
| 8. Balance (done) | Six realms against the cave, all classes, days 4–15 | M | No destination wins every dawn |

The original plan stopped after phase 2 to play the pilot. Each realm still has to pass the review below.

### The stage engine (phase 1)

- `stage.ts` has `TileStage`, the ground a cavern and a realm share. `sim.stage` is whichever the hero stands on, or null.
- `systems/stage.ts` does the walking, sight, routes and traps. `systems/cave.ts` keeps the expedition: rooms, waves, gates, gear, guardian.
- `stage-plan.ts` builds a stage from rows of text, near the origin. Letters become marks the realm reads.
- `passes/stage.ts` draws the rock, supports and pots for both. `passes/realm/stage-realm.ts` is the shared realm frame.
- `greybox.ts` is the proving room. `realm-review.mjs greybox` captures it.

### Realms built of rooms (from phase 2)

- `systems/realm-rooms.ts` runs what every such realm shares: a plan of rooms in text, foes that wake as the hero walks in, a second wave, gates, bridges, cinders, the boss, the keeper and the root home. Each realm is a subclass in `systems/realms/` with its own rule.
- `passes/realm/kit.ts` is what a realm's art must supply; `stage-realm.ts` draws it. `passes/stage-foes.ts` draws foes and bosses for caves and realms alike.
- `realm-boss-looks.ts` re-carves a cavern boss's body for each realm's own.
- `realm-bot.ts` plays them. `realm-rooms.test.ts` runs every class through every such realm.

### Engineering notes

- **Coordinates.** Cave tile keys hold ±2,048 tiles, about ±24,500 units. The realms sit at 40,000 to 140,000, so their keys would collide. Build stages near the origin, as caves do.
- **Coupling.** `bakeCaveChunk`, `CaveFlow`, `chamberRelief` and `placeCaveTraps` already take plain data. The work is in `sim.ts`, `systems/cave.ts` and `systems/foes.ts`, which test `cave` directly. Introduce `stage` there first, with no change in cave behaviour.
- **Shared drawing.** Each realm pass repeats the lantern, hero, particles, post and HUD code. Move that into one realm frame so faults like the missing shots cannot affect single realms.
- **Loading.** Build and bake during the walk to the arch, as `prepareCave` does.
- **Cost.** In these captures, realms used up to 411 draw calls and 6,400 triangles; caves reached about 1,360 and 16,000. Treat the cave as the ceiling, then confirm on a phone.
- **Mobile bundles.** Regenerate both after runtime changes.

## Review for each realm

The scripted runs (`npm run arcade:realms`) cover the first four. The rest need a person: none has been signed off by play yet.

- [ ] The scripted run takes 45 seconds or more, meets at least 15 foes of three kinds, and loses HP. Jötunheim counts sleepers and hunters; Helheim may use eight foes.
- [ ] The realm's rule forces at least two decisions that change the ember by 3 or more.
- [ ] Every class can finish on its opening day with ordinary gear, and a careless run fails.
- [ ] Falling by HP and by ember both wake the hero at a hearth that is still lit.
- [ ] In a small grayscale frame, a viewer can point out the path, the threat and the destination.
- [ ] No two rooms in the realm could be swapped without someone noticing.
- [ ] Draw time stays within the cave's on the same phone.
- [ ] Played beside a cave run, you would choose it again.

## Decisions to confirm

The plan assumes the first answer to each.

1. **Should realm foes cost HP?** Yes. Without it, fights have no weight. The alternative is blows that only cost ember.
2. **Is 60–90 seconds right?** It is slightly shorter than the measured cave run, so the two compete for the day's expedition.
3. **Should gifts have a second level?** Yes, once each. The alternative is score and personal bests only.
