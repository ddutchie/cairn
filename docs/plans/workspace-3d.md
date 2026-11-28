# The Workspace 3D — Architecture Plan (Item 3)

Upgrade **The Workspace** (`shared/arcade/workspace/`) from stacked 2D voxel slices (`drawStack`) to a true rotatable, zoomable **3D isometric office** running on the shared WebGL2 `PortRenderer` (desktop Canvas2D+WebGL2 and mobile `WebViewArcadeView`).

## Why now
- Stacked 2D slices (`drawStack`) draw every voxel layer as a separate 2D bitmap stamp per entity and can't rotate, cast real shadows, or light surfaces dynamically.
- `PortRenderer` already gives us greedy-meshed voxel models (`meshFromModel`), 16 per-pixel point lights, real-time sun + radial point-light shadows, MRT HDR bloom, and 0.5–1 ms frames on both desktop and mobile Duo.

---

## Core Design

### 1. Camera & Controls (One-Thumb + Desktop Friendly)
- **Default angle:** Familiar 3/4 isometric perspective looking down into the open-cutaway office (matching today's layout readability at first glance).
- **Orbit & Zoom:**
  - Drag horizontally (or `Q`/`E` / arrow keys) to gently orbit the camera around the office (±35° or full 360° with automatic cutaway walls so front walls never block desks).
  - Pinch / scroll to zoom in on a single project desk or pull back to see the whole floor + Week Wall.
  - Double-tap / `R` resets to the hero isometric angle.
- **Picking (Click / Tap):**
  - Replace 2D bounding-box hit tests with `screenRay()` / `raycastHeightfield()` (already in `shared/arcade/pixel/raster3d.ts`) against desk AABBs, worker capsules, the robot, the cairn, the wall clock, and Week Wall pins — so clicking any desk, person, card, or note works cleanly from any orbit angle.

### 2. Lighting & Day-Night Mood
- **By Day:** Directional sun streaming through the skyline windows (`SHADOW_VS` / 2×2 PCF sun shadows cast real window-mullion and desk shadows across the oak planks, shifting across the floor with the real wall-clock hour!).
- **By Night:** Office dims; each active worker's **monitor** and **warm desk lamp** become real point lights (up to 16 in `uPtPos[16]`), casting soft pools of warm amber and cool monitor-blue light + radial shadows across paper piles and nearby desks.
- **Agent Robot & Celebrations:** The robot's visor LED and active tool-call glow bloom softly via MRT HDR bloom; confetti and paper-ball swishes become true 3D arcs with shadows on the floor.

### 3. Mesh Reuse & Zero Sim Rewrite
- **Sim stays 100% shared:** `OfficeSim` (`shared/arcade/workspace/sim.ts`) already tracks 2D floor coordinates `(x, y)`, walkability grid, desk placements, workers, robot, janitor, cat, cairn stones, and live workspace state (tasks, notes, agent tool calls).
- **Models → 3D Meshes:** Every existing voxel `Model` (desks, chairs, monitors, mugs, plants, bonsai, recycling bin, robot, workers, cat, cairn stones) converts directly via `meshFromModel(model, scale, zScale, true)` (flat-shaded for the forward rig) and caches once at startup.
- **Static Room Chunk:** Floor oak planks, Zen sand garden, walls, skyline windows, and Week Wall frame bake into a single static chunk (`uploadStatic("room-" + layoutGen, ...)`), so only moving entities (workers, robot, cat, paper balls, floating labels) stream each frame.
- **Crisp 2D Overlays on Top:** Project desk labels, agent writing bubbles, Week Wall due-task cards, and the clickable board/note inspection popovers stay crisp 2D Canvas overlays projected via `worldToScreen()`.

### 4. Mobile & Desktop Hosting
- **Desktop:** `OfficeRenderer3D` uses `createCanvasBackend(canvas, { gpu3D: true })` directly inside `WorkspaceOffice` — live Zustand store subscriptions stay identical.
- **Mobile:** Host `The Workspace` in `WebViewArcadeView` (with a lightweight `officeSnapshot` message pushed whenever the mobile SQLite workspace refreshes every few seconds, and `openCard` / `openNote` / `openChat` messages back to native Expo Router).
- **Fallback:** Keep the existing 2D `OfficeRenderer` behind a feature flag during rollout until every interaction (desk board/notes, Week Wall, wall clock, manager door, janitor closet, cairn, cat, robot) reaches parity.

---

## Milestones

1. **M1 — 3D Room + Desks Prototype:** Convert room shell + desks + paper/book piles + wall clock to `Framebuffer3D` (`gpuOnly`) with isometric `Cam3D`, day/night lighting, and raycast desk picking.
2. **M2 — Animated 3D Cast:** Convert workers (using `RigKit` jointed limbs!), robot, cat, manager, janitor, and cairn stones; wire 3D paper-ball arcs and confetti.
3. **M3 — Orbit/Zoom + Cutaway Walls + Week Wall:** Add smooth drag-orbit, pinch-zoom, automatic front-wall cutaway, and 3D Week Wall view.
4. **M4 — Mobile WebView Bridge + Cutover:** Wire live workspace refresh + tap-to-open bridge on mobile, test folded & unfolded iPhone Duo, and retire the 2D slice renderer.
