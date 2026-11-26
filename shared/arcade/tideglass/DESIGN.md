# Tideglass — Game Design & World Vision

## What It Is
**Tideglass** is a *Short Hike*-inspired 3D voxel mountain descent and clockwork island mystery. You play as **the Wick**, an oilskin lighthouse tender starting at the snowy summit beacon and descending through Alpine ridges, Pine Forest, and Ebb Shore over one slow, non-looping day (`calm → wind → squall → ebb`).

## What We're Trying to Achieve
- **Chunky Low-Res 3D Traversal:** Real perspective 3D (`shared/arcade/pixel/raster3d.ts`) with a shoulder camera looking down the path, Z-buffered terrain & voxel meshes, and **hop + oilskin gliding** (`Space` / `J`) off its cliffs.
- **Readable Island Geography:**
  - **One Mountain:** the summit lighthouse sits on a cone, and one shelf winds down it three times to the sea. The wall of the turn above is on your left, the drop on your right.
  - **4 Distinct Zones:** `PEAK` (snow, lighthouse, tide mill), `ALPINE` (slate, radio mast, harbour hut), `FOREST` (pine groves, lens vault), and `SHORE` (ferry dock, sunken ebb flats).
  - **Environmental Storytelling:** a pale trail, signs and stone cairns before each rib, a wooden bridge over the mill stream, and a sweeping lighthouse beam during the squall.
- **No Grind, No Quest Markers:** A **Brass Notebook** (`L`) records what you witness and overhear; five interlocking secrets lead to awakening the Tideglass Lens Vault.

## The Mountain
All of the geometry is in `terrain.ts`, described by how far round the spiral a point is and how far across the shelf. `mesh.ts` builds the triangles along the same lines, so cliff faces and lips are exactly where the sim says they are and nothing hangs over an edge.
- **The way down is round the mountain.** A wall separates each turn from the next, both ways. Going back up is back along the same path.
- **Ribs of rock** reach most of the way across the shelf from alternate sides, and the trail weaves round their open ends. Holding forward stops at one, so a busy stretch can't be run straight.
- **Glide shortcuts are earned.** With the first four pieces of sea glass, a hop and held glide leaves a lip anywhere, down to the turn below. Never upward.
- **The mill stream** crosses the first turn from the wall. With the bridge up there is still the dry outer ledge.
- **Edges:** brown rock and boulders along each lip. The Wick keeps a little further from a wall's foot than from a lip.

## Your Workspace Is the Mountain
`Island` in `terrain.ts` is built from the arcade's projects (up to six), so the mountain changes as the work does.
- **Each project owns part of the path.** The path is cut into six stretches, shared out in order of project id; with fewer projects, some hold two. A flag in the project's colour stands where its ground begins, with its name when you are near.
- **Open tasks are ribs.** None when the stretch is clear, then one (1–3 tasks), two (4–7) or three (8 or more). Clearing work opens the way.
- **Overdue tasks are rockfall and dead pines**, up to five of each.
- **Notes grow as pine groves**, thicker with every note up to eight.
- **The map** marks the flags and says how the stretch you stand in is doing (`GARDEN: 5 OPEN`, `ALL CLEAR`).
- **Shape from identity, state from work.** The cliff line, the places and the sea glass are seeded from which projects there are. Finishing a task changes only its own stretch; adding or removing a project deals a new mountain.
- The loaders pass at most twelve open tasks and eight notes per project, so the map says `12+` at the cap.

## Camera and Controls
- The camera (`camera.ts`) swings to face down the path from wherever the Wick stands. It checks the line to the Wick against the ground and the ribs, and climbs or closes in so nothing solid hides them.
- **Nothing is removed to keep the Wick in view.** A prop on the line of sight is drawn see-through (every other pixel).
- Steering is by the screen: up is away down the path, left and right are sideways. Walking into a lip or wall at an angle slides along it. A tap walks there by a found route.
- **Touch takes two fingers:** one steers while another taps or holds HOP.

## The Loop Between the Beats
The day's clockwork beats (sluice lock, crate move, flare, squall, ebb) are minutes apart. What fills the time between them:
- **Sea glass (24 pieces)** sits off the trail, mostly out toward the drops, with a quota per altitude band. Every piece is on firm ground and can be reached on foot.
- **Glide stamina.** The oilskin glides for 75 frames and refills on the ground. Every 4 pieces of sea glass add 30 frames, which opens longer lines down the mountain. Glide is the reward for exploring, and exploring is how you get more glide.
- **Touch has a HOP button** (tap to hop, hold to glide), so phones get the same traversal as keyboards.

## The Map
The screen stays clear until you ask: the **MAP** button (or `M`) opens the mountain from above, north up. It shows the spiral coloured by zone as far as you have been (grey beyond), the ribs along that stretch, the places you know (yellow when their moment is near) and a red dot for you. The day holds still while it is open, as with the notebook.

## Leads, Not Markers
- A **compass strip** under the HUD shows only places the Wick *knows*: seen within 210 units, mentioned by an islander, or read in the hut ledger. Each NPC teaches the places they talk about.
- A lead **glows** when its moment is near (the mill before the lock, the mast during the flare, the lamp before the squall, the flats at ebb), so the clockwork reads without a quest log.
- The HUD's second row names the **next beat you know about** and its time (`SLUICE LOCKS 2:38`).
- **The crate move waits for the culprit.** The move is due at `MOVE_F`, or 900 frames after the Wick first nears the dock, whichever is sooner. The culprit heads for the crate from well before the scheduled time (it is a long way down), or as soon as an early move is set, and the crate moves only once they are standing at it. You witness it only if you're at the dock then. A culprit who can't get there within `MOVE_GRACE` (40 s), such as Ios coming down from the summit, lets the crate go unseen, and the harbour ledger names them instead.

## The Shore
- The last turn drops to a **beach** and runs into the sea. The Wick can't swim: open water blocks, but the wet edge can be waded (`isSea` averages the ground over a few steps).
- The trail's last stretch is a **causeway** under water until ebb, shown as stepping stones and a sandbar when bared. It's only bared if the sluice was kept open, so jamming the mill is what makes the flats reachable.

## Look
- The ground follows altitude (sand, dune grass, forest, meadow, slate, snow) with soft noise patches, grain, strata bands on the walls, and surf along the sea's edge. There's no checkerboard, and the snow is left plain.
- The Wick is a yellow oilskin with a flared hem, swinging arms, dark boots, a pack with a rolled tarp, a red scarf and a wide sou'wester, with a two-step walk.
- The light changes with the phase (calm, warm wind, a blue squall, violet ebb), and so do the sea's colour and swell.
- Frame budget: far stretches of the mountain are drawn with fewer strips, and scenery stops at 600 units, where the fog has taken it.
