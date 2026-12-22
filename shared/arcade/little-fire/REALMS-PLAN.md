# A Little Fire: Norse realms plan

The plan for the World Tree and its realms, the sub-game that goes up while the cavern goes down. What is built and how it works now is in `DESIGN.md`, under "The World Tree and the Bifröst". This file keeps the whole plan, including the realms that are not built yet. Where the build changed the plan, the plan below says so.

The cavern goes down; the World Tree goes up. A root of the tree opens on the valley's rim from day 4, and each of its branches leads to one Norse realm. The hearth never leaves the valley: the hero carries an ember of it in a lantern, the valley stands still while they are away, and whatever fire is left comes home to the hearth. If the ember dies, the hero falls back to the hearth as after a cavern fall, so a trip can never put the fire out. The first realm is the Bifröst, a bridge of light that is only solid where the ember's glow falls, judged at the far end by Heimdall.

## Status

| Step | State |
|---|---|
| The ember, taken at the reflected hearth in the dream camp | Built |
| The root on the rim, the dream camp, one expedition a day shared with the cavern | Built |
| The Bifröst: six spans, rune posts, holes, void gusts, snuffers, Heimdall's gate and gifts | Built |
| Ratatoskr and more for the dream camp to hold | Not started |
| Niflheim, then the later realms | Not started |

## How the fire works today

The plan builds on the rules the game already has:

- **Fuel.** The hearth holds 0 to 100 fuel and starts a run at 65. A log adds 18. It burns about 0.0085 a tick by day and 0.022 by night, rising 10% a day and more in storms (`clock.ts`, `tuning.ts`). At 0 the run ends: "THE LITTLE FIRE WENT OUT".
- **A day is short.** One cycle is 90 seconds. Day and dusk together are about 59 seconds, and that is all the time there is to chop wood.
- **The cavern freezes the valley.** `enterCave` calls `suspendSurface`, and while `sim.cave` is set the clock, the fire's burn and every surface system stop. A cavern trip costs the hearth nothing while it lasts.
- **The cavern opens by day, once a day.** `canEnterCave` needs daylight and no attempt yet that day.
- **A fall in the cavern never kills the fire.** `fallInCave` wakes the hero by the hearth, takes the wood they carried, burns the fire lower, and always leaves at least 15% fuel. The cavern then seals until dawn.
- **Warmth already matters.** `isWarmAt` and the chill system (Act IV and blizzards) slow a hero who is away from the fire, torches or camp fires.
- **The story already points this way.** The dawn lines say the raiders were fires fed until nothing was left, the Titans are drawn to warmth, and the first ember lies below the valley with its old Keeper. Act IV is already called The Long Winter, and Valhalla follows the Cinder Trial.

## The fire rule on realm trips: carry an ember

The hearth never leaves the valley; the hero carries a piece of it. The ember is the hero's fire in the realms: its fuel is their time there, and its glow is how far they can see. The hearth stays the one fire that ends the run.

1. **Going in.** Entering the tree is free. The hero wakes in a dream of their own camp at the tree's roots (built; this replaced taking the ember at the valley's hearth before the climb).
2. **Taking the ember.** At the dream camp's reflected hearth, whose flame is the real fire's, each take moves 10 fuel from the real hearth into the lantern, up to 30. It is refused while the hearth would drop below 35, so a trip can never leave home on a sliver.
3. **Home stands still.** The trip reuses the cavern's `suspendSurface`, so the valley freezes while the hero is inside. The ember taken is the whole cost to the hearth. Nothing burns in the dream camp.
4. **The ember in the realm.** It burns down at its own rate, faster in cold or wind. Its light radius follows its fuel. Warm spots in a realm (braziers, forges, springs) stop the drain while the hero stands in them, as `isWarmAt` does on the surface.
5. **Coming home with fire left.** Whatever fuel is still in the lantern goes back into the hearth, along with anything found that feeds it. Walking back out through the camp's doorway returns it too. Careful play costs the hearth almost nothing.
6. **If the ember dies.** The realm goes dark and the hero falls back to the valley, as in a cavern fall: they wake by the hearth, lose what they carried from the realm, and the bridge is closed until dawn. The hearth has only lost what was taken, so it can never go out because of a trip.

Every path ends at the hearth:

```
root (free) → dream camp → take 10/20/30 at the reflected hearth → bridge
  bridge → Heimdall → home by the hearth, ember + gifts into the hearth
  bridge → ember dies → home by the hearth, hearth only lost what was taken
  dream camp → doorway → back at the root, ember returned
```

**Why freeze home instead of letting it burn.** Day and dusk last about 59 seconds. If the hearth kept burning while the hero was away, a one-minute crossing would eat the whole day's chopping time and the realms would be a trap rather than a choice. Freezing also reuses code the cavern already trusts, saves included.

A harder version fits Valhalla instead: an oath, **Bound Ember**, where the hearth keeps burning at day rate while the hero is in the tree. That puts the old tension back for players who asked for it.

## Where you enter: the World Tree's root

A root of the World Tree breaks through the ground on the valley's rim, at a seeded spot clear of the cavern mouths. Above it, a grey trunk rises, so the tree reads from camp the way the mountains do.

- **When it opens.** Dawn on day 4, at the start of Act II. The Act II card says it has opened, and the compass shows it while it is open.
- **How you go in.** Walk to the root and press ENTER THE WORLD TREE. It costs no fire.
- **One expedition a day.** Each day you choose the cavern or the bridge, not both. The day's expedition is spent on the first step onto the bridge, so a hero can look into the dream camp and walk back out. In Act III that is a real choice: a day on the bridge is a day the guardian is not wounded.
- **Inside the tree.** The dream camp at the roots is the hub: a clearing walled by roots, with the tent, the doorway back out and the reflected hearth. The first branch leads from it to the Bifröst. Later branches lead to the other realms. Ratatoskr, the squirrel who carries insults between the eagle at the top and the serpent at the roots, is planned to live there as the guide and heckler who says which branches are open. (The plan first called this hub the Crown, at the top of the tree; the dream camp at the roots took its place.)

## First realm: the Bifröst crossing

It is a single lane, so it is cheap to build, and it shows off the ember rule better than any other: **the bridge is made of light, so it is only solid where the ember's glow falls.** A strong ember shows a long stretch of bridge ahead; a weak one shows a few steps.

The loop:

1. **Walk the first branch** out of the dream camp onto the bridge. It won't hold a hero with an empty lantern. The camera sits behind the hero; the void falls away on both sides.
2. **Cross six spans** between five rune posts. Each span adds one hazard, so the first crossing teaches them in order.
3. **Light the rune posts.** Lighting one costs 2 ember fuel. A lit post is a warm spot, so the ember stops draining while you stand there, and it stays lit for the rest of the run, so later crossings are brighter.
4. **Reach Heimdall at the far end.** He only lets you pass if your fire is still burning.
5. **Ride home.** A flash of light sets you down by the fire. What is left in the lantern goes into the hearth.

| Span | Hazard | How you deal with it |
|---|---|---|
| 1 | None | Learn that the bridge only shows inside your light |
| 2 | Broken planks | Holes that only show inside the light. A step into one is caught by the light at the last post, for 4 ember |
| 3 | Void gusts | Telegraphed 2 seconds ahead; shelter by a rune post or lose 3 fuel |
| 4 | Snuffers | Pale, burned-out flames that latch onto the lantern and drain 1 fuel a second until struck |
| 5 | Gusts, snuffers and more holes | Choose between sheltering and swatting |
| 6 | The long dark | No post, four holes and three snuffers; arrive with enough glow to see it |

The snuffers come from the story already in the game: they are what a fire becomes when it is fed until nothing is left, the same as the surface raiders, only cold. They go for the ember, not the hero, so combat stays light and the crossing cannot end the run. Each class's normal attack and skills work on them.

## Heimdall's test

**Heimdall judges the ember, never the hearth**, so nothing on the bridge can end the run.

- **Arriving with any fire** opens his gate. He reads the ember: 12 or more fuel is bright, 6 or more steady, less is faint.
- **Lit posts count too.** Three or more posts lit this run raise his judgement a step, so a player who spent fuel lighting the way is rewarded even if the ember arrives low.
- **Glow sets the gift.** Every crossing earns his word: tonight's raiders all come from the side he names, and the dusk ticker repeats it. Steady adds a rainbow shard, 36 fuel straight into the hearth. Bright adds Gjallarhorn: a third fewer raiders tonight. (The plan first had the shard as a log that burns as two and the horn as a call that stops the night's boss for 10 seconds; the build made both simpler.)
- **Arriving dark** is not possible: if the ember dies anywhere on the bridge, the bridge goes with it. You wake by the hearth, and the bridge is closed until dawn.
- **Past his gate is Asgard.** On a first crossing the gate opens only to send you home. After the Cinder Trial on night 12 it could open onto Valhalla, tying this realm to the Valhalla mode that already exists (not built).

Taking 10, 20 or 30 fuel is the real decision. Thirty shows more bridge and survives more snuffers, but if the crossing goes badly the hearth is 30 lower going into the night. Ten is safe for the hearth but means walking the dark spans almost blind.

## Later realms

Each realm tests the ember a different way, so the same lantern plays differently in each. The valley itself is Midgard, the world in the middle of the tree.

| Realm | Opens | How it tests the ember | What it reuses |
|---|---|---|---|
| Niflheim, the frost mists | Act II, day 5 | Cold drains the ember twice as fast. Hot springs are the only warm spots, and the mist hides the path beyond your light | Chill, mist and snow systems |
| Jötunheim, the giants' hills | Act III | Sleeping giants wake when your light touches them. You can shutter the lantern: it burns slower and lights less, so you sneak half-blind | Titan rigs and the slam telegraph |
| Svartalfheim, the dwarf forges | Act III | Forges only work when you light them from the ember. Spend fuel to forge, carry less home | Cavern chambers, chests and relics |
| Muspelheim, the realm of fire | Act IV | The ember gains fuel here instead of losing it, but past the lantern's limit it flares, and the flare draws fire giants. Come home full without getting caught | Cinder Titan, embers, afterlife look |
| Helheim, below the roots | Act IV, from the cavern's deepest chamber | No light reaches here except yours. Hel bargains: trade fuel for something lost, like a relic you gave up | Cavern descent and story cards |

Helheim is the one realm entered from below, through the cavern, so the two sub-games meet. Hel can never bring back a dead hearth: a fire that has gone out ends the run, always.

Alfheim and Vanaheim are left for later. They have less to say about fire, so they need a stronger idea before they earn a branch.

## Rewards that feed the fire back

Every realm sends something home that helps the hearth, so a good trip pays back more than it took. Numbers are starting points for tuning.

| Realm | What comes home | What it does for the fire |
|---|---|---|
| Any | Fuel left in the lantern | Goes straight back into the hearth |
| Bifröst | Rainbow shard | 36 fuel into the hearth (built) |
| Bifröst | Heimdall's word or Gjallarhorn | Names where tonight's raiders come from, or thins tonight's raid by a third (built) |
| Niflheim | Rime resin | The hearth burns 25% slower for one night, like a night of Slow Coal |
| Jötunheim | Giant's hearthstone | A permanent relic: the hearth holds 115 fuel instead of 100 (`fire.maxFuel`) |
| Svartalfheim | Dwarf-forged grate | A permanent relic: gusts and brute bites take 30% less from the hearth |
| Muspelheim | Muspel coal | Fills the hearth to its limit at once; one a run |
| Helheim | A lost thing returned | A relic you gave up, or the wood lost in your last fall |

The two permanent relics take a relic slot like the cavern's, so they compete with what the chest offers rather than stacking on top of it.

## Story spine

The realms extend the story the game already tells rather than replacing it.

- **Where the fire came from.** Long ago the Keeper climbed the World Tree to Muspelheim and carried one ember home to Midgard. Every hearth in the valley was lit from it. The first ember in the cavern is that ember.
- **Why the dark hunts it.** Muspelheim's fire is hungry. Fires that were fed until nothing was left became the raiders in the valley and the snuffers on the bridge. The Cinder Titans are Muspel's giants, drawn to the last warmth in Midgard.
- **Why it matters now.** Fimbulwinter is coming: the endless winter before the end of the world. In the game it is Act IV, The Long Winter, which already brings the run's first snow. If the hearth goes out, Midgard goes cold.
- **What the trips are for.** Each realm tests the fire the Keeper's way: cold in Niflheim, giants in Jötunheim, craft in Svartalfheim, hunger in Muspelheim, loss in Helheim, and faith at Heimdall's gate.
- **How it ends.** After the Cinder Trial, Heimdall's gate opens onto Valhalla, and the run carries on as the Valhalla mode does today.

Ratatoskr carries the story between trips. His gossip can ride on the dawn ticker beside the lines that are already there, for example: "RATATOSKR SAYS THE EAGLE THINKS YOUR FIRE IS SMALL. THE SERPENT THINKS IT IS SMALLER."

## Build order and open questions

Each step runs `npm run arcade:fingerprint` before and after, as the act work did, and explains any change to the hash.

1. **The ember and the dream camp.** Built.
2. **The root and realm mode.** Built.
3. **The Bifröst.** Built.
4. **Ratatoskr and the camp as hub.** His lines on the dawn ticker, and the camp's branches choosing a realm.
5. **Niflheim**, then the later realms in the order of the table above.

Open questions:

- [x] Should the cavern and the tree share one expedition a day? Built as shared, spent on the first step onto the bridge.
- [ ] Is Act II, day 4, the right time for the root to open, or should it wait for Act III? Built at day 4.
- [x] Should the ember take a fixed 10, 20 or 30, or should the player hold the button to fill it? Built as 10 a press, up to 30.
- [ ] Do lit rune posts and other realm progress last only for the run, or carry over between runs? Built as run-only.
- [ ] Does the Bifröst camera sit behind the hero, or does a side view read better? Built behind the hero; not yet tried on a phone.
