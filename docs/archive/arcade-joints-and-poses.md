# Arcade characters: joints, sockets and layered poses

Status: **complete** (2026-12-05), all six phases on `feat/little-fire-weather-story`. Kept as the execution record; see "Outcome" at the end. Scope: `shared/arcade/pixel/rig.ts`,
Little Fire's foes, hero, NPCs and penguins, and any later game that animates
characters. Other games' rigs (Wayfinder, Tideglass, Powder Run) move over
only when they need to.

## Should we do this?

Yes, but as a structured rig and pose layer over what we have. Skinned meshes
are not part of it.

Today's bone-pile bug is the warning sign. The cave pass called `foePose` but
not the kind's `lastPose` hook, so a struck-down skeleton stood frozen until its
shaman died. Nothing was wrong with the skeleton. The pose was assembled in two
places, from many hooks, and one place skipped a step. Each new foe makes that
easier to get wrong.

### What we have

- **Parts from a voxel classifier.** `buildRig` splits a voxel model into rigid
  parts with a `classify(x, y, z)` function per model. Each part turns about a
  pivot taken from its bounding box (`"top"`, `"bottom"`, `{ top: n }`, or a
  hand-placed point). The hero's classifier and its arm pivot `[-3.7, 0, 12.6]`
  are hard-coded in `character-rigs.ts`.
- **A flat part list.** Parts carry a parent index, but in practice every rig
  is one level deep: a body, plus legs, arms and a head hung off it. There are
  no elbows, knees, spines or tails. Joints are addressed by name strings
  (`posePart(kit, pose, "armL")`), and a misspelt name fails silently.
- **Many pose hooks, applied in a fixed order.** A foe's pose is built from up
  to seven hooks in `FoeDef`: `basePose`, `pose`, the shared strike wind-up,
  `posePost`, `worldPitch`, `lastPose` and `squash`, plus `planted`,
  `strideRate`, `rearUp` and `glow`. Each hook rewrites `pitch/roll/yaw` in
  place, so how they combine depends on their order. The surface and cave
  passes each run their own copy of that order (fixed today for `lastPose`,
  `planted` and `glow`).
- **Rigid parts on both renderers.** The software renderer draws each part's
  triangles through `drawTri`. The GPU and Metal path draws each part as a
  resident mesh with its own transform. This is cheap, and it suits the voxel
  look.
- **Equipment is baked into the model.** Hero rigs are cached per
  class × armour × weapon (`heroRig` key). Each combination re-voxelises and
  re-splits the whole model.
- **Separate one-off systems.** Death debris (`Debris.shatter`) works per part
  and already does the right thing. The cave boss has its own rig and drawing
  code (`cave-boss-visual.ts`, `cave-boss-models.ts`).

### What keeps hurting

1. **Pose logic is spread out and depends on order.** Adding a state such as
   downed, stunned or carrying means picking the right hook among seven and
   hoping every pass runs it.
2. **No joints between parts.** Every limb is one rigid stick, so crawling,
   piling, bowing and climbing all have to be faked with root `lift`.
3. **Poses can't blend.** A strike can't be layered over a walk with a weight,
   and nothing fades between states. Changes snap: the pile shows up the same
   tick the skeleton falls.
4. **Equipment is baked in.** Weapons can't swing apart from the hand, the
   hero-rig cache grows with every item, and a held torch or carried log needs
   a new model.
5. **Hand-tuned pivots.** Each new model is a guess-and-check loop in the model
   viewer.

## Goals

- One function decides a character's pose, and every pass calls it: surface,
  cave, model viewer, title screen and the native app.
- Joints in a real hierarchy (hip → knee, shoulder → elbow, spine → neck),
  declared as data and checked when the rig is built.
- Poses built from weighted layers with short blends, instead of hooks that
  overwrite each other.
- Sockets: named attachment points (hand, back, head) where a separate mesh is
  drawn with the joint's transform.
- Rigid voxel parts stay rigid. No vertex skinning: it would blur the voxel
  look and cost a new GPU path. Joint caps (a small voxel block at an elbow or
  knee) hide the gaps.
- Frame cost the same or lower, on the software renderer and on Metal.

## Non-goals

- Skinned meshes, weight painting, or importing glTF or FBX skeletons.
- Physics ragdolls. `Debris` already covers death, and settling a bone pile can
  be a short keyframed clip.
- Rewriting games that don't need any of this.

## Design

### 1. Skeleton as data (`pixel/skeleton.ts`)

```ts
interface JointSpec {
  name: JointName;            // string-literal union per skeleton type
  parent: JointName | null;
  pivot: PivotAt;             // same forms as today, plus { joint: "x", offset }
  limits?: { pitch?: [number, number]; roll?: [number, number] };
  cap?: { size: number; color?: string }; // voxel block drawn at the joint
}
interface SkeletonSpec<J extends string> {
  joints: readonly JointSpec[];
  sockets?: Record<string, { joint: J; offset: V3; yaw?: number }>;
}
```

- Shared skeleton templates: `BIPED` (pelvis, spine, neck, head, upper and lower
  arm on each side, upper and lower leg on each side), `QUAD`, `WINGED`,
  `PENGUIN`. A kind picks a template and lists what it overrides. Today's flat
  rigs fit by leaving the lower joints empty.
- The classifier stays, since it's how voxels become parts. It returns a joint
  name instead of an index, and a test checks that every named joint gets at
  least one voxel or is marked optional.
- `buildRig` checks the result: parents come first, names are unique, pivots
  fall inside the model's bounds, and limits are ordered. Joint names are typed,
  so `posePart(kit, pose, "armL")` is checked at compile time.

### 2. Poses in layers (`pixel/pose-layers.ts`)

A pose is the rest pose plus a stack of layers, each with a weight and an
optional joint mask:

| Layer | Example | Notes |
|---|---|---|
| Base | walk, trot, hover, idle | From `gait` and speed, as `humanoidPose` and `quadrupedPose` are today |
| Action | strike wind-up, cast, chop | Upper-body mask, so it layers over the walk |
| State | downed, bone pile, asleep, carried | Full-body override, blended over a few ticks |
| Additive | flinch, breathing, wind sway, a twitch | Added on top of the rest |
| Root | lift, world pitch, squash | Kept apart from the joints |

- Clips are pure functions `(t, params) → partial pose`, with small keyframe
  helpers. They stay code, not files, so they're cheap and testable.
- `FoeDef` loses `basePose`, `pose`, `posePost`, `lastPose`, `worldPitch`,
  `planted`, `strideRate` and `rearUp`. In their place a kind declares
  `anim: (e, brain) => AnimRequest`, which says which gait, action and state are
  wanted and with what parameters. One shared `evaluatePose(kit, request,
  blendState)` builds the pose. The surface pass, the cave pass, the model
  viewer and native all call it, which removes the kind of bug fixed today.
- The blend state (the previous state layer and when it changed) lives on the
  enemy's render-side record, not in the sim, so the sim stays deterministic.

### 3. Sockets and equipment

- Weapons, shields, torches, carried logs, lanterns and hats become separate
  small meshes, drawn at a socket with the joint's transform.
- The hero rig is cached per class only, which removes the armour × weapon
  explosion. Armour stays baked into the model because it changes the
  silhouette.
- Weapon trails and hit-arc tells can read the socket's position in the world,
  instead of an offset guessed from the hero's facing.

### 4. Joint caps

At joints with a `cap`, a small cube is drawn in the parent's colour, turned
halfway between the parent and child rotations. It hides the gap rigid parts
open up when an elbow or knee bends. The cost is a couple of triangles per joint.

### 5. Renderers

- **Software:** `drawRig` walks the joints in order, as `partTransforms` does
  now, and draws the socket meshes after the parts.
- **GPU and Metal:** each joint is still one resident mesh with one transform,
  and socket meshes are just more of them. Neither path needs a new shader. The
  native app (`NativeGame.js`) runs the same shared TypeScript, so it picks this
  up without changes. Check this once in the native build.
- **Debris:** `shatter` takes the joint transforms as it does today. Sockets
  break off as debris of their own: a skeleton's sword drops apart from its arm.

### 6. Tools

- In the model viewer: joints drawn as dots and lines, socket gizmos, a slider
  for each layer's weight, and a state picker (downed, pile, asleep). Run it
  with `npm run arcade:play`.
- A test that every foe kind evaluates a pose in every state without
  non-finite numbers or out-of-limit joints, and that the surface and cave
  passes give the same pose for the same input.

## Phases

1. **One pose path (small, do first).** Make `evaluatePose` the only way any
   pass builds a pose, keeping the current hooks behind it. Add the test that
   the surface and cave passes match. This fully covers today's bug class.
2. **Typed skeletons.** Move to `SkeletonSpec` with typed names and build-time
   checks, keeping the same flat joints. Hero, foes, NPCs and penguins move
   over with no visible change, checked with screenshot diffs from
   `arcade:play`.
3. **Pose layers.** Replace the seven hooks with `anim` requests and layers.
   Move the foes over one kind at a time, starting with skeleton (the pile
   state, with a blend), titan (rear-up wind-up) and bat (winged hover). Delete
   the old hooks once no kind uses them.
4. **Deeper joints and caps.** Add elbows and knees to `BIPED`, and split the
   classifiers for the hero and two or three foes that benefit (skeleton,
   brute, shaman). Use the result for better crawl, pile, bow and climb poses.
5. **Sockets.** Hero weapons and torch, skeleton blades, and Bram's lantern.
   Shrink the hero-rig cache key. Make socket pieces break off as debris.
6. **Optional: the cave boss** moves onto the same skeleton, if phases 1–5
   show it fits.

Each phase ships on its own, with a changelog line only where players can see
the change (phases 3–5).

## Risks

- **Frame cost.** More joints means more transforms and more draw records. Keep
  the joint count per character at 14 or fewer, and measure with the existing
  bench (`bench:graph-ui` is graphs only, so use the arcade profiler in
  `arcade:play`) on the iPhone Metal build before and after phase 4.
- **Voxel splitting at elbows and knees.** Small models (skeleton 9×5×13) may
  not have enough voxels to split cleanly. Allow optional joints, and leave the
  lower limbs out where they would be one voxel.
- **Behaviour drift during phase 3.** Tells must keep their timing, because
  players learn the beats. Snapshot-test each kind's pose at key ticks (strike
  beat, wind-up peak) before and after.

## Open questions

- Should clips stay code-only, or should the model viewer write keyframes to
  JSON?
- Should Wayfinder, Tideglass and Powder Run move onto skeletons now, or only
  when they next need animation?
- Should the cave boss's custom rig be folded in (phase 6), or kept as a
  deliberate one-off?

## Outcome (2026-12-05)

| Phase | Commit | What landed |
|---|---|---|
| 1 One pose path | `220ca614` | `evaluateFoe` in `passes/foes.ts` decides a foe's whole look; surface pass, cave pass and model viewer call it. Fixed the cave pass ignoring `strideRate` and the viewer applying `lastPose` twice. |
| 2 Typed skeletons | `83971490` | `JointName` union, `PartSpec.parent` by name, `RigSpecError` for structural mistakes, `kit.issues` for soft ones. Every shipped rig is tested clean; foe slots come from the rig. |
| 3 Pose layers | `a0df6521` | `FoeDef`'s ten pose hooks became one `anim` block (`gait`, `stride`, `planted`, `base`, `rearUp`, `action`, `state`, `pitch`, `squash`, `glow`). `FoeState` cross-fades by key; the titan's slam uses `blend: 0` so its tell keeps the beat. 132 kind/state/tick cases matched the old hooks exactly. |
| 4 Knees, elbows, caps | `ee47f604` | `JOINTED_BIPED_PARTS`, `bipedRig(..., joints)`, `PartSpec.cap`. Jointed: skeleton, lurker, titan and the hero. Brute, shaman and the small foes stay flat (too few voxels to split). |
| 5 Sockets | `92640119` | `withSockets`, `kit.held` and `pose.held`; held meshes draw at their joint and break off in `Debris`. The hero's weapon is a held mesh at `handR`, so bodies cache per class × armour and weapons per class × weapon. |
| 6 Cave boss | this commit | Kept as a deliberate one-off (see below), with slots from its own joints and a clean-rig test for all 15 profiles. |

Also: the model viewer centres rig previews on their rig (`preview.focus`, `7e5e8ec7`), has `HERO RIG` previews (walk, swing, death), and `arcade:sheet` takes `SHEET_T` to capture animated previews mid-loop.

**Cave bosses, follow-up.** After review the bosses got the two cheap wins: `limbBend` splits each two-legged boss's arms and legs at their middle (12 of 15; the four-legged Reavers keep theirs), and `drawCaveBoss` eases into being dazed or recovering through `fadePose` (`pixel/pose-fade.ts`, now shared with `evaluateFoe`), while attacks snap in as tells.

**Cave boss decision.** The boss already uses the shared pieces (`buildRig`, typed joints, `posePart`, `drawMovingRig`), so it gets phases 2 and 5 for free. Its pose is a state machine over 15 generated profiles (attack shapes, dazed, recovery) that are not foe kinds. Folding it into `FoeAnim` would mean turning it into one, for little visible gain. Revisit if the boss gets new states that should cross-fade.

**Frame cost.** `npm run arcade:stress -- little-fire 233 339` (jitless, night 8 worst case), before the plan (`f8bc26db`) against after: draw average 51.6 → 52.7 ms; actors 10.28 → 10.71 ms, of which the hero 1.37 → 1.63 ms (extra parts and caps) and foes 7.12 → 7.24 ms. About 2% of the frame. Not yet measured on the iPhone Metal build.

**Open questions, answered for now.** Clips stay code. Wayfinder, Tideglass and Powder Run move onto skeletons only when they next need animation (their rigs already get typed names and checks through `buildRig`). The cave boss stays a one-off.
