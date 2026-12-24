# iOS EDR presentation prototype

This standalone app presents a synthetic WebGL frame from a WKWebView on an
RGBA16Float Metal layer in extended-linear sRGB. The three reference patches
are 1×, 2×, and 4× SDR white, subject to display headroom. The switch caps all
three at SDR white for comparison.

The native renderer sources (`NativeGameView.swift`, `NativeGameScript.swift`, `NativeRayScene.swift`,
`NativeGPUTimers.swift`, `NativeGame.js`) live in the Expo module
`mobile/modules/native-arcade`; this project compiles them from there.

The game script runs in Hermes (`mobile/modules/native-arcade/hermes`), from the copy CocoaPods fetched
for the Cairn app: run `npx pod-install` in `mobile/` once if `mobile/ios/Pods/hermes-engine` is missing.
Launch with `--engine jsc` to run it in JavaScriptCore instead.

Generate the Xcode project with `ruby mobile/prototypes/edr/make-project.rb`
using the same `xcodeproj` gem as CocoaPods. Open the printed project, select an
HDR-capable iPhone or iPad, and choose your development team for the CairnEDR
target. The simulator can verify that frames arrive, compile, and present.
Use a physical device to judge brightness, ray tracing, and performance.

## Quick start (CLI)

Bundle ID: `dev.cairn.edr-prototype` · Team ID: your Apple Developer Team ID (`DEVELOPMENT_TEAM` in Xcode / `mobile/ios/Cairn.xcodeproj`).

The generated `.xcodeproj` links directly to `mobile/modules/native-arcade/ios/*.swift`, so Swift-only edits only need a rebuild. If you change game JS (`shared/arcade/`), regenerate the bundle (`node mobile/scripts/gen-gpu-arcade.js && node mobile/scripts/gen-native-arcade.js`) and re-run `make-project.rb`.

### 1. Generate the project and find your target UDID

```bash
PROJ=$(ruby mobile/prototypes/edr/make-project.rb)
xcrun devicectl list devices            # physical devices (look for "available (paired)" / "connected")
xcrun simctl list devices booted        # booted simulators
```

### 2. Build, install, and benchmark on a physical device (required for ray tracing)

```bash
UDID=<device-udid>
TEAM=<your-team-id>
DD=/tmp/cairn-edr-device-dd

xcodebuild -project "$PROJ" -scheme CairnEDR -configuration Release \
  -destination "id=$UDID" -derivedDataPath "$DD" \
  DEVELOPMENT_TEAM="$TEAM" -allowProvisioningUpdates build

xcrun devicectl device install app --device "$UDID" \
  "$DD/Build/Products/Release-iphoneos/CairnEDR.app"

xcrun devicectl device process launch --console --terminate-existing \
  --device "$UDID" dev.cairn.edr-prototype \
  --metal --fullscreen --gpu-timers --perf-log --muted
```

### 3. Build and run in the iOS Simulator (compile & presentation check only)

> **Note:** The iOS Simulator's virtual Metal device reports `supportsRaytracing == false`, so `NativeGameView` forces `quality low` and `rayScene = nil` (`Ray tracing off`). Always use a physical device to profile or visually verify `NativeRayScene` / RT passes.

```bash
SIM_UDID=<simulator-udid>
DD=/tmp/cairn-edr-sim-dd

xcodebuild -project "$PROJ" -scheme CairnEDR \
  -destination "id=$SIM_UDID" -derivedDataPath "$DD" build

xcrun simctl install "$SIM_UDID" \
  "$DD/Build/Products/Debug-iphonesimulator/CairnEDR.app"

xcrun simctl launch --console "$SIM_UDID" dev.cairn.edr-prototype \
  --metal --fullscreen --gpu-timers --perf-log --muted
```

### Common launch flags

- `--metal --fullscreen --muted` — launch directly into the native Metal Night 8 fixture
- `--gpu-timers --perf-log` — print 1-second frame pacing, CPU/GPU percentiles, RT instance/bent/rebuild counts, and per-pass GPU timings to stdout
- `--realm <id>` — a new day 10 run inside a World Tree realm (`bifrost`, `niflheim`, `jotunheim`, `svartalfheim`, `muspelheim`, `helheim`), or `camp` for the dream camp; `svartalfheim@B` stands before that mark on its room map (here the bellows forge); `--hero melee|range|magic|keeper` picks the class. The Realms button in the rail (Metal scene) does the same without relaunching
- `--bench-night N` — night N played by the autopilot from dusk to dawn; add `--bench-minutes M` to hold the night for M minutes with 16 foes always up and nothing able to die (heat, long runs; each minute reports on its own)
- `--bench-cave` — scripted camp → cavern run (writes `Documents/bench.txt`)
- `--quality low|balanced|high` — select starting tier (default `high`)
- `--no-rt`, `--no-rt-shadows`, `--no-rt-bend` — toggle RT features for A/B comparisons
- `--view <name>` — inspect a single pass (`final`, `ao`, `gi`, `gi-raw`, `reflect`, `foam`, `albedo`, `normal`, `light`)

The WebView packs linear values from 0 to 4 into RGBA8 and sends base64 over
the script bridge. Metal decodes the range to a float drawable. The benchmark
compares synchronous readback with JavaScript and built-in base64 encoding,
then asynchronous WebGL pixel-pack-buffer readback with the fastest available
encoder. Each mode warms up for 12 frames and records 60 successful frames.
Only one frame is in flight, with the next requested after Metal completion.

Use the launch argument `--wide` for 440×320 instead of 233×320. This raises the
payload from about 398 KB to 751 KB of base64 per frame. The UI and device log
report throughput and p95 timings for fence wait, readback, encoding, bridge
round trip, native submission, and Metal execution. The round trip includes
native submission and GPU work but excludes display scanout.

## Results and direction

On the physical iPhone Duo, the 440×320 synthetic workload reported 8× current
and potential EDR headroom.

| Transfer | FPS | P95 wait | P95 read | P95 encode | P95 bridge round trip |
| --- | ---: | ---: | ---: | ---: | ---: |
| Synchronous, JS base64 | 60.1 | — | 2 ms | 6 ms | 2 ms |
| Synchronous, built-in base64 | 60.1 | — | 4 ms | 1 ms | 4 ms |
| Pixel pack buffer, built-in base64 | 59.7 | 9 ms | 1 ms | 1 ms | 3 ms |

On the iPhone 17 simulator at 233×320, pixel-pack-buffer readback reached
60.1 fps, compared with 47.8 fps for synchronous readback with built-in encoding.
The physical Duo reached about 60 fps with both at 233×320. These short windows
measure a synthetic frame and exclude gameplay, temperature effects, and scanout.

Start a game-integrated experiment with native Metal presentation and built-in
base64. Compare synchronous readback and a pipelined pixel-pack-buffer path
under the actual frame load before choosing a shipping transport. Measure
p95/p99 frame time, extra latency, and sustained performance with the normal
SDR path as the baseline. Keep the 2D HUD at reference white.

## A Little Fire gameplay test

The generated project also includes the current mobile arcade bundle. Choose
**A Little Fire** for a fresh run or **Night 8** for the existing busy-fight
fixture. The EDR switch changes presentation during the same run. The
corresponding launch arguments are `--game`, `--night8`, and `--sdr`.

On the HDR path, WebGL packs the finished 3D scene into RGBA8 for synchronous
readback. The native layer restores extended sRGB, converts it to linear light,
and presents it in an RGBA16Float drawable. The WebView draws the HUD, touch
controls, and 2D effects over the transparent scene region at SDR white. Only
one scene transfer is in flight. The WebView keeps drawing while waiting, so
its measured frame cadence can include frames where Metal repeats the last
scene. The transfer count distinguishes these cases.

Short Night 8 runs on the physical Duo reported 7.81× current EDR headroom.
The following are observed warmed 120-frame windows:

| Output | WebView cadence | P95 / P99 frame interval | P95 read / bridge | Native scene transfers |
| --- | ---: | ---: | ---: | ---: |
| SDR | about 60 fps | 17 / 17–18 ms | — | — |
| Native HDR | 59.5–60 fps | 17 / 17–18 ms | 6–7 / 3 ms | 119–120 of 120 |

One HDR launch had a 506 ms p99 in the first window. A repeat had 64 ms,
compared with 62 ms on the tested SDR launch. Startup variance and thermal
headroom need longer runs before the path can be considered ready to ship.
The benchmark reports GPU completion rather than actual scanout, and the
physical display comparison has not been visually graded.

### Crisp and output resolution

In either game scene, **Crisp** switches between Off, 2×, and 4×.
**Resolution** sets how many of those pixels are presented. **Game** averages
back to the logical pixel grid, **Double** presents up to 2× in each dimension,
and **Full** presents the full Crisp output. At Crisp Off all three settings
present the game grid. The benchmark panel shows the actual output dimensions
and the number of native scene transfers per 120 WebView frames.

Use `--crisp-off` or `--crisp4` to override the default 2×, and `--double` or
`--full` to override the default Game output when launching from Xcode or
`devicectl`. Full resolution sends more data over the prototype bridge. In a
short Night 8 run on the physical Duo, 4× Full reached 844×912 with about
60 WebView frames per second, but transferred 72–98 distinct native scene
frames in observed 120-frame windows. Game output is the better setting
for comparing lighting at the intended pixel density.

### Full screen and standalone game services

Tap **Full screen** to hide the benchmark controls and fill the window. The
upper-right button returns to the controls, and the upper-left badge reports
the scene's frame rate. The game retains its WebView and simulation when the
layout changes. Use `--fullscreen` to launch directly into this presentation.
Native safe-area insets are forwarded to the in-game HUD.

The regular **A Little Fire** scene stores a local run and high score.
**Night 8** is a separate fixture and leaves that run alone. Sound uses the
shared arcade cues and ambience recipes through Web Audio. Touch the game once
to start audio on iOS. The app forwards gameplay haptics and pauses the
simulation and audio when its scene goes inactive. Use **Mute** or
`--muted` for a silent benchmark. The **Metal** scene plays through the app's
own `SoundEngine.swift` instead and needs no first touch. Like Cairn, it is
silent when the phone is on silent. `--audio-levels` prints its levels.

### Native simulation probe

Launch with `--native-sim` to run the existing Night 8 simulation in
JavaScriptCore with no WebView. It reports timing percentiles for 240 simulation
steps after fixture setup. This measures the simulation only. The next boundary
to investigate is feeding the shared renderer's geometry and sprite data to a
native Metal renderer, without transferring complete pixel frames.

### Direct Metal mode

Choose **Metal** or launch with `--metal --fullscreen`. This starts the real
Night 8 fixture in an in-process JavaScriptCore context. The shared game
renderer records triangles and primitive HUD commands into typed arrays.
Swift caches terrain geometry in a Metal buffer, uploads the dynamic
triangles and HUD, and presents the scene through a float drawable. There
is no WKWebView pixel readback or base64 frame transfer on this path.
The WebView modes remain selectable for comparison.

The first native renderer covers world meshes, directional and point light,
distance fog, pixel HUD text and primitives, and UIKit touch input. It does
not yet reproduce the WebGL post stack, sprite overlays, or the standalone
WebView game's audio and save integrations.

On the physical Duo at 233×339, Night 8 delivered about 28–29 scene fps.
Reducing the transfer from three expanded vertices to one record per
triangle made GPU upload cheap (0.03–0.08 ms p95). The simulation plus
JavaScript draw-stream construction remained 24–39 ms p95 in the observed
windows. The existing WebView-backed HDR path previously delivered near 60
fps at Game output. The next comparison should separate scene traversal
and command packing before moving hot work to Swift.

The span-only profiler separates simulation, game render passes, and triangle
packing. In warmed Night 8 windows on the Duo, mean time per rendered frame
was 8.1–8.8 ms terrain, 6.4–7.5 ms actors, 3.9–4.1 ms props, 2.4–3.4 ms
HUD and blit excluding packing, 1.9–2.0 ms dynamic packing, and 0.7–0.8 ms
simulation. These are means per stage. Total JS build was about 29–35 ms
at p95 in the same windows. Terrain is already caching the land mesh;
profile animated water and the other terrain subpasses individually before
changing ownership. Actors are the next candidate for reusable meshes and
per-instance transforms.

### Resident river experiment

The native renderer uploads the cached river cells when the terrain version
changes. Metal expands each cell into a quad and animates its ripples and
view-dependent color in the shader. Launch with `--stream-river` to restore the
original per-frame triangle stream and compare in the same prototype binary.
The normal WebView renderer continues to use its existing water path.

During the busy 233×339 Night 8 windows on the Duo, the streamed river and
land-rig refresh took about 4.6–4.9 ms per frame in JavaScript. The resident
path averaged 0.01–0.02 ms for the corresponding section and retained 499
river cells. Total mean terrain time fell from about 8.3–8.9 ms to about
3.7–4.7 ms across the first five windows. Scene throughput stayed around
28–29 fps during the busy fight, with substantial remaining actor and prop
costs. River timing measures JS work, not GPU shading cost.

### Actor and rigid prop instancing

The Metal mode caches mesh-space geometry and submits affine transforms
for each rig part or rigid mesh. Poses, hit squash, tint, and emission
still come from the shared renderer. Rigid props use the same cache.
Meshes with wind deformation or stipple continue through the triangle
stream. Use `--stream-meshes` to disable instancing while keeping the
resident river enabled.

On the Duo at 233×339, the same Night 8 fixture ran at roughly 28–30 scene
fps with streamed meshes and 54–58 fps with instancing across the first eight
reported windows. Actor preparation fell from roughly 7–9 ms mean to
1.2–1.9 ms in the first five windows. In a stable draw-stream check,
dynamic triangles fell from 10,644 to 5,670 with 62 mesh instances.
Typical warmed JavaScript p95 fell into the 12–15 ms range, with periodic
23–25 ms windows still observed. The measurements describe the prototype
with basic lighting and do not include the shipping WebView post stack.

### First native post pass and shadow/prop timing

Metal now extracts bright scene color at half resolution, applies a separable
blur, and adds it back before the SDR HUD. Use `--no-bloom` to compare.
In matching 475×334 Night 8 windows on the unfolded Duo, GPU time was
about 0.99–1.02 ms p95 without bloom and 1.04–1.13 ms with bloom.
Scene cadence was roughly 56–57 fps in both runs.

Before the shadow maps, CPU-generated grounding fans averaged about
0.6–0.75 ms in the opening comparison windows. The profiler tracks fan
generation separately from surface decals.

The props line is CPU scene construction. At 475×334, total props cost
about 3.1–3.4 ms mean in the opening windows. Trees were the largest slice
at about 1.8–1.9 ms, followed by decor at 0.7–0.8 ms. The separate upload
line was 0.07–0.10 ms p95 for the entire scene.

## Native renderer roadmap

Use the same Night 8 fixture, output dimensions, and screen pose for each
on/off comparison. Record scene FPS, p95/p99 frame intervals, JavaScript
build and Metal GPU time, and a matched SDR/HDR capture. Use the WebView
renderer as the visual reference. Repeat promising changes in a moving
cavern scene and a sustained session on hardware.

| Phase | Work | Exit check |
| --- | --- | --- |
| CPU headroom | Move sway for reusable meshes to Metal. Profile the remaining props, HUD, land-cache refreshes, and comparable long frames. | Approach 60 distinct scene frames/s at Game output in Night 8. Identify p99 spikes before adding expensive passes. |
| Shadow maps | Render directional sun/moon shadows and one point-light shadow in Metal. The native default skips CPU blob fans. | Compare directional and campfire silhouettes, measure GPU cost, and verify off-screen coverage and sustained device performance. |
| Materials and atmosphere | Port material tags and normal/depth inputs, then volumetric fog and emissive bloom refinements. Bring water reflections and ambient occlusion over individually, followed by indirect light if the budget holds. | Compare fire, thin foliage, fog occlusion, river edges, and cavern lights. Each pass has an isolated debug view and on/off timing. |
| Temporal quality | Add motion vectors and history rejection, then test temporal upscaling and reactive effects. Keep the pixel grid and HUD separate from scene reconstruction. | Moving silhouettes, sparks, and camera pans remain stable at Game, Crisp 2×, and Crisp 4× where the device can sustain them. |
| App integration | Reuse saves, audio, haptics, and input from the current game routes. Add an opt-in iOS renderer with SDR fallback. Keep shared simulation and game assets usable by the WebView backend for Android. | A longer thermal run, fold/unfold, resize, background/resume, and save/continue all pass on a physical iPhone. |

### Metal tree sway

Resident mesh instances carry wind and wake displacement. Metal applies
per-vertex weights from the original mesh, falling back to the existing
height-squared curve, then recomputes face normals. Stippled foreground
meshes keep the triangle path for the existing fade. Use `--cpu-sway`
for the comparison.

On your unfolded Duo at 475×334 in Night 8, mean tree work dropped from
1.82–1.93 ms to 0.57–0.74 ms in the first five reported windows. Total props
dropped from 3.16–3.48 ms to 1.37–1.68 ms. Typical JS p95 improved from
12.87–13.93 ms to 11.92–12.98 ms with the recurring high windows still
around 23–24 ms. Scene cadence remained near 56–58 fps. This leaves the
HUD and intermittent rebuilds as CPU profiling priorities alongside the
next visual phase, shadow maps.

### Directional shadows

The native renderer now renders a 1024×1024 orthographic depth map for
the sun or moon. It uses the shared WebView light projection and texel
snapping, then shades with filtered depth comparisons in Metal. Resident
terrain and instances, streamed geometry, and the recorder's off-screen
caster buffer feed the map. Instanced mesh deformation is shared between
the depth and color passes so tree shadows move with the leaves.

Use `--no-directional-shadows` to disable the sun/moon map and
`--shadow-day --shadow-debug` to isolate its coverage in daylight.

At 475×334 in Night 8 on the unfolded Duo, total GPU p95 rose by about
0.1–0.2 ms across matching early windows. Scene cadence was about 56–57 fps
both ways. The simulator daylight debug view showed cast silhouettes
from trees, actors, and props. Full off-screen actor coverage and
sustained device performance remain to verify.

### Campfire shadows

The native renderer uses a six-face depth atlas with 256×256 texels per
face for one point light. It prioritizes the player's lit campfire and
can use a shadow-enabled camp light or the cave torch when the main fire
is unavailable. The map filters occlusion on the selected light's direct
contribution. Other lights still illuminate the scene. The native path
skips CPU blob fans from the first frame and continues drawing surface
decals.

Use `--point-shadow-debug` to view point-light visibility and
`--no-point-shadows` to measure the directional-only baseline. Add
`--blob-shadows --no-point-shadows` for the previous grounding comparison.

In the first six Night 8 windows at 475×334 on the unfolded Duo, median
GPU p95 went from 1.29 ms to 2.04 ms with the point map enabled. Median
scene cadence was about 57 fps in both runs, and blob generation read
0.00 ms. The simulator debug view showed cast silhouettes from the
hero and surrounding geometry.

### CPU trace after shadow maps

The native HUD now streams one record per rectangle and Metal expands it
into triangles. Consecutive pixels in a glyph row share one rectangle.
For nine matching Night 8 frames, the overlay used about 83% fewer bytes
and gave the same per-pixel draw order and colors. On the unfolded Duo at
475×334, typical opening JS p95 fell by about 2 ms. The steady cadence
stayed around 57 fps, and the highest windows still reached 21–23 ms.

The per-frame trace attributes about 12–15 ms of those slow frames to
land mesh rebuilds, plus about 2.5–3 ms for geometry packing. A controlled
400-frame WebGL-recording replay saw scorch changes trigger 22 of 23
rebuilds. Scorch updates currently regenerate the full visible land mesh
and cause the WebGL backend to repack its static buffer. Localizing those
updates would benefit Metal and WebGL on desktop and in the mobile
WebView. The software rasterizer draws terrain directly, so it has a
different recurring cost. Its initial ground bake is shared with both
GPU paths.

The terrain cache now holds fully dark scorch marks stable, ignores
marks outside its coverage, and tracks each visible mark as it fades.
The same 400-frame Night 8 replay went from 23 land rebuilds to 11.
The initial bake also reuses adjacent noise samples with the same height
output.

### Resident grass

Metal uses the shared blade template and the same meadow, reed and tall
grass placements as WebGL. The prototype uploads the tuft buffer only
when its version changes and draws it in one instanced call. Wind and the
hero's trample radius run in the vertex shader. WebGL's wake-driven
parting around other movers is still open.

On the unfolded Duo at 475×334 in Night 8, about 1,400 tufts were resident.
Median GPU p95 across six opening windows after startup was 2.08 ms with
`--no-grass` and 2.12 ms with grass. Median scene cadence was 59 fps in
both runs. A separate 180-frame movement trace issued 23 grass updates
and 12 land updates, so profiling while moving still matters. The next
shared CPU target was separating scorch changes from the land mesh.

### GPU scorch marks and contact occlusion

Scorch marks now update the terrain material from a small list of world
positions, radii and fade values. Metal and WebGL shade the affected
ground and keep the terrain mesh resident. Software rendering continues
to bake marks into its terrain colors. In the same 400-frame Night 8
replay, land rebuilds dropped from 11 to 1 after startup. The remaining
rebuild was a terrain coverage change. A Chromium check verified that
adding and removing a scorch changed the rendered land while its mesh
version stayed fixed.

Metal now stores scene depth for a six-tap screen-space ambient
occlusion pass before bloom and the HUD. Use `--no-ao` to compare or
`--ao-debug` to inspect the mask. This is the first depth-based post pass
in the native path. Across seven opening windows after startup at
475×334 on the Duo, median GPU p95 was 2.24 ms with AO disabled and
2.37 ms with AO enabled. Both runs held a median of 60 scene fps.

### Volumetric fog

Metal marches the same weather-driven mist layer at half resolution with
6–12 samples per ray. It samples the directional and campfire shadow maps
for light scattering, reduces density around the shared wake clearings,
and resolves against scene depth before bloom and the HUD. A pixel with
no reliable half-resolution sample marches to its own depth, keeping
fog on thin foreground grass. Use `--cozy-night` for the fireside
fixture, `--cozy-exit` with the fixture to replay the return to combat,
`--cozy-cycle` to profile entering and leaving at two camera angles,
`--no-fog` for comparison, and `--fog-debug` to inspect the volume.

Parity with WebGL's `vol.ts`:

- Each pixel offsets its march steps by WebGL's blue-noise tile, stepped by the
  golden ratio every frame. A temporal pass then reprojects the half-res fog
  through the camera (sky at 360 units), clamps the history to the new march's
  3×3 range, and keeps 78% of it. That smooths 6–12 steps into a soft volume.
  It needs TAA's previous camera; `--no-fog-temporal` turns it off.
- Wakes swirl the mist as well as parting it. Moving wakes pile it up on their
  rim and curl the noise along their velocity; still ones turn it gently. The
  velocities and Tideglass's lighthouse spot cone come through `fog` in the
  frame result, outside the 268-float uniform block.
- Flames burn the air around them clear: a sphere around each point light,
  a quarter of its reach and at most 50 units. The flame reads crisply and its
  glow stays a halo further out. Without it, the campfire sat inside a bright
  blob of its own in-scatter.
- Every projectile stamps a wake and leaves still marks 20 units apart, so
  shots cut corridors through the mist (shared `little-fire/render.ts`, so
  WebGL has it too). WebGL's `vol.ts` clears around flames the same way.
- Bloom needs no transmittance dimming here: the fog resolves into the scene
  before bloom reads it.

At night, TAA 1×, GPU p95 was 4.95 ms without fog and 5.37 ms with it. The
temporal pass costs about 0.05 ms.

In the early Night 8 comparison on the unfolded Duo at 475×334, median
GPU p95 rose from 2.36 to about 2.76 ms with fog. Scene cadence stayed
around 60 fps.

### Terrain during traversal

The shared renderer retains land and river cells that stay visible and
keep the same coarse/fine stitching. A change in baked terrain materials
invalidates the cache. In a controlled dry 360-frame route, the 23
coverage updates produced identical terrain and river bytes. In the
local interpreter replay, terrain build p95 dropped from 12.13 to
3.46 ms. A coverage change still repacks the combined resident buffer.

### Grass refreshes and land spikes

The renderer caches seeded grass placement per world. When coverage
changes, it reuses the stored tufts and still samples snow where needed.
In the same local 280-frame route, grass refresh p95 fell from 6.01 to
0.57 ms on dry ground and from 5.50 to 1.71 ms in snow. Tuft counts,
order, positions in XY, sizes and yaw matched. Heights differed only at
floating-point rounding precision.

The native trace now reports the worst props frame by category and the
worst land frame by material or coverage. A separate local replay forced
wetness changes and measured 8.92 ms median for a material rebuild and
2.21 ms for movement with the same material. The current renderer still
rebuilds the surface when the baked material changes.

### Resident terrain chunks

Metal and WebGL keep 240-unit terrain chunks resident. Coverage or
stitching changes upload only the affected chunks. Both backends release
chunks that leave the terrain window and skip out-of-range chunks in
point-light shadow passes. Snow and melt changes can still invalidate
all visible chunks.

Use `--terrain-walk` for the controlled rectangular route and add
`--flat-terrain` to use a single Metal terrain buffer for comparison.
Across eight matching movement windows on the Duo at 475×334, chunking
reduced uploaded land triangles from 331,399 to 193,927. Median JS p95
fell from 12.20 to 10.50 ms, scene cadence rose from 57.8 to 59.1 fps,
and GPU p95 stayed around 2.6 ms. A separate 300-frame replay matched the
same triangles with both upload paths.

### Rim traversal, grass coverage, and rain

`--edge-walk` drives the same diagonal out to the playable rim and back.
`--uncached-ridge` disables the new cache for exact terrain lattice heights
beyond the baked square. In the matched edge windows on Duo at 475×334,
median JS p95 fell from 20.56 to 16.42 ms. The 835×352 interpreter replay
matched terrain bytes and measured 14.82 to 9.08 ms terrain-coverage p95.

Grass fades by shrinking the blades over the outer 70 world units.
Wide views use a larger radius, and the resident tuft window includes
a margin beyond the fade. Balanced WebGL uses a stable seeded subset.

GPU rain darkens dry land and grows rounded puddles from the baked road
mask. The mask uploads once per world, rain changes a material value per
frame, and snow still uses baked materials. Use `--wet-ground` to start
the native fixture with rain and fully wet terrain.

### Terrain worker and GPU handoff

Shared work is committed as `1df0b655` (`Arcade: build upcoming terrain in a
background worker`). The prototype and the HDR bridge edits
(`20ec6947`) are on the `feat/native-metal` branch.

The same cell mesher in `shared/arcade/little-fire/passes/land-mesh.ts`
runs in a browser Worker for WebGL and in a separate JavaScriptCore context
on a serial dispatch queue for Metal. It receives a world snapshot once and
subsequent bounded batches of cell coordinates, LOD masks and material inputs.
The renderer adopts results at a frame boundary and ignores stale world or
material results. A small, same-radius camera move can hold the previous terrain
for one frame. First display, large camera moves, material changes and any
cells still missing after the wait use the synchronous builder. The software
renderer keeps its existing terrain draw path.

From the repository root:

```sh
node scripts/generate-terrain-worker.js
node mobile/scripts/gen-gpu-arcade.js
node scripts/generate-terrain-worker.js --check
node mobile/scripts/gen-gpu-arcade.js --check
npm run type-check:all
npm run test:fast -- shared/arcade/little-fire shared/arcade/gpu shared/arcade/pixel/raster3d.test.ts
git diff --check
```

Build and run on a paired device. Set `TEAM_ID` and `DEVICE_ID` for the
current machine. Run these from a checkout of `feat/native-metal`.

```sh
project=$(ruby mobile/prototypes/edr/make-project.rb)
derived=/tmp/cairn-edr-game-device
xcodebuild -project "$project" -scheme CairnEDR -destination 'generic/platform=iOS' \
  -derivedDataPath "$derived" DEVELOPMENT_TEAM="$TEAM_ID" build
xcrun devicectl device install app --device "$DEVICE_ID" \
  "$derived/Build/Products/Debug-iphoneos/CairnEDR.app"
xcrun devicectl device process launch --device "$DEVICE_ID" --terminate-existing --console \
  dev.cairn.edr-prototype --metal --fullscreen --shadow-day --edge-walk
```

- Run Metal again with `--sync-terrain` appended for the control. Omit launch
  flags for the default prototype screen, or use `--metal --fullscreen` for
  normal play. The periodic Metal log reports `background built N cells` and
  reports terrain coverage, packing and the slowest CPU frame separately.
- For the actual WKWebView worker, launch with `--night8 --fullscreen --edge-walk`
  in place of the Metal arguments. Look for `WebGL terrain worker built N cells`.
- For the nighttime transition, use `--metal --fullscreen --cozy-cycle`.
  The fixture enters and leaves Cozy Mode from two camera angles. Compare the
  highest transition CPU frame and settled frame rate separately. Exclude
  the initial application startup frame from these traversal comparisons.
- The worker parity test covers fine and stitched cells, the river, snow and
  the outer rim. It generates the same cells in a different order to catch
  sampling differences that could open visible seams.

On the Duo at 475×334, the first 21 reporting intervals after startup on the
cold rim replay had a median of 59.9 scene fps and a 16.2 ms worst JavaScript
frame with the worker. The synchronous control measured 59.8 scene fps and a
16.7 ms worst frame. The offline WebGL bundle completed worker batches in
Chromium and the actual WKWebView replay logged more than 6,000 cells built.
The committed tree passed all 343 arcade tests, the full type check and both
generated-asset checks.

Next work is GPU parity. Use the nocturnal fireside scene as the visual baseline
for reflections, indirect light and temporal passes. Measure one new pass at a
time on Metal and WebGL, with the same camera, resolution and effect settings.
Keep the cold rim and Cozy Mode CPU replays as regression checks. If CPU
pressure still shows up, examine synchronous fallback counts, bridge decode
and upload time before increasing the worker batch size. A truly asynchronous
first frame or large camera jump still needs independently resident coarse
coverage. The current worker deliberately keeps the existing synchronous
fallback for those cases.

### 120 Hz and frame pacing

CairnEDR runs Metal mode at 60 fps so the phone stays cool. Launch it with
`--120` to ask for 120 Hz (80–120 Hz range); the 120 Hz figures below need it. `make-project.rb` merges `CADisableMinimumFrameDurationOnPhone`
into the generated Info.plist; without it iPhones hold apps at 60 Hz. The
device setting Accessibility › Motion › Limit Frame Rate also caps every app
at 60 Hz while `maximumFramesPerSecond` still reports 120, so check it first.
`make-project.rb` needs the CocoaPods gems:
`GEM_HOME=/opt/homebrew/Cellar/cocoapods/1.17.0_1/libexec ruby …`.

The periodic log adds a pacing block: panel rate, frames presented, refreshes
missed (from presented-time gaps), present gap p50/p95/p99/max, and the cause
of each miss (CPU frame over one refresh, main thread late, previous frame
still on the GPU, drawable wait), plus CPU frame time (JS, upload and encode).

Buffers that JS rewrites every frame (uniforms, world, HUD, instances, shadow
casters) rotate through three slots, and two frames may be in flight, so the
CPU builds frame N+1 while the GPU draws frame N. Occasional uploads (terrain
chunks, river, grass, meshes) get a new buffer instead of overwriting one an
in-flight frame may read. `--serial` keeps one frame in flight as the control.

Night 8 at 475×334 on the Duo, 20 one-second windows each:

| Mode | Scene fps | Missed refreshes / s | Present gap p99 | CPU frame p50 / p99 | GPU p95 |
| --- | --- | --- | --- | --- | --- |
| `--serial` | 113–115 | 5–7 (cause: previous frame on GPU) | 16.67 ms | 4.9 / 6.9 ms | 2.2–2.4 ms |
| Ringed, 2 in flight | 120 | 0–2 after the startup window | 8.33 ms | 4.9 / 7.0 ms | 2.2 ms |

The serial run also stayed near 60 fps for its first 15 windows before settling.
At 120 Hz the CPU frame is lower than at 60 Hz (6–10 ms p50), probably because
the CPU clocks higher. About 1 ms of CPU p99 headroom and about 6 ms of GPU
time remain per refresh for the temporal passes.

### Temporal AA and temporal upscaling

Metal mode now runs TAA by default, ported from
`shared/arcade/gpu/shaders/taa.ts`:

- The four world projections (terrain and dynamic triangles, meshes, river,
  grass) add a Halton (2, 3) sub-pixel jitter over 8 frames. Shadow maps
  are not jittered.
- Motion is the camera's alone for now. The resolve rebuilds the nearest
  surface in each 3×3 neighbourhood from depth and projects it with last
  frame's camera, which Swift keeps. Actors and swaying meshes rely on history
  clipping. Per-object motion needs JS to send last frame's instance transforms.
- A ping-pong depth target supplies the disocclusion test. The history is a
  ping-pong rgba16Float pair. It is read with the 5-tap Catmull-Rom filter
  and clipped toward the YCoCg neighbourhood box. Blend weights match WebGL.
  There is no glow/reactive mask yet.
- The resolve runs after AO, fog and bloom. The HUD draws straight into the
  drawable after the finish pass, so it never enters the history.
- Uniform floats 268–287 (beyond the 268 JS writes) carry the jitter and last
  frame's camera.

Flags: `--no-taa` (control), `--crisp 2|4` (scene at N× game pixels),
`--taau` (with `--crisp`, render at half that size per side and rebuild the
full size over frames), `--sharpen N` (CAS strength in percent after TAAU,
default 25). `--capture N` writes presented frame N to the app's
`Documents/capture.png`. `devicectl device capture screenshot` returns a black
frame for this layer. Copy the PNG off with:

```sh
xcrun devicectl device copy from --device "$DEVICE_ID" --domain-type appDataContainer \
  --domain-identifier dev.cairn.edr-prototype --source Documents/capture.png --destination capture.png
```

Night 8 at 475×334 game pixels on the Duo, 120 Hz, two frames in flight:

| Mode | Scene size | Output size | GPU p95 | Refreshes missed / s |
| --- | --- | --- | --- | --- |
| `--no-taa` | 475×334 | 475×334 | 2.2 ms | 0–2 |
| TAA | 475×334 | 475×334 | 2.4 ms | 0–2 |
| `--crisp 2` | 950×668 | 950×668 | 4.8 ms | 0–2 |
| `--crisp 4 --taau` | 950×668 | 1900×1336 | 6.6 ms | 0–1 |
| `--crisp 4` | 1900×1336 | 1900×1336 | 5.9–9.1 ms (18.5 in one run) | 0–20; 99–105 fps in windows over 8.3 ms |

Stills at frame 900: TAA smooths the stair-stepped grass at Game size but
softens it. TAAU 2× → 4× gives clean blades and edges for about a third of the
GPU time of full Crisp 4×. Motion (camera pans, sparks, actors) is not
yet checked.

Some runs drift a refresh ahead of the display and stay there:
`nextDrawable` blocks for about 3.8 ms each frame and the CPU frame reads as
exactly one refresh. Frames still arrive on time, but a frame of latency is
added. This is not specific to TAA. A first TAA run had no wait at all. Skipping
the next tick after a blocked `nextDrawable` drains the queue (`drained N` in
the log). A version that skipped while two presents were outstanding missed
about 40 refreshes/s because presented callbacks arrive late.
In the rerun after this change, no mode drifted (`drained 0`), so the drain has
not yet been exercised on the device.

TAAU 2× → 4× held a steady 6.4–7.1 ms GPU p95 over 18 windows. Full Crisp 4×
ranged from 5.9 to 9.1 ms in the same scene and dropped frames whenever it
crossed one refresh, so TAAU is the setting that holds 120 Hz at 4× output.

### Per-object motion vectors

The native build uses the same per-object motion as WebGL's `aVel`:
`Framebuffer3D.beginMotion` / `endMotion` set `fb.motionX/Y/Z` around each
mover's draw (`drawMovingRig`, wildlife and so on). The native capture hooks
run inside those draws, so `NativeGame.js` reads the motion at capture time.
It needs no shared-code change and tags no movers separately. Anything tagged
for WebGL moves correctly here too.

- Packing: one float per world triangle (slot 15, previously unused) and per
  mesh instance (instance stride 20 → 24 floats). The value is an exact
  integer: 1 + three 8-bit axes over ±8 world units, where 0 means none. At
  120 Hz a mover covers far less than 8 units per frame. Larger jumps fall back
  to camera motion, as WebGL drops them above 24.
- Shaders: every world vertex is projected now and, minus its motion, with
  last frame's camera. The world fragment writes a second target (rgba16Float:
  uv offset to last frame, last frame's view depth, written flag). Terrain,
  river and grass carry camera motion only.
- The resolve takes the nearest surface's motion from that target. The
  disocclusion test compares against the mover's own last-frame depth. Sky
  pixels, which write none, still use depth-based camera reprojection.
- `--camera-motion` ignores the movers' own motion, as the control.

Night 8 on the Duo at 120 Hz: GPU time is unchanged within run-to-run
variation (TAAU 2× → 4×: 4.4–6.0 ms p95 with motion, 4.4–5.8 ms camera-only).
The window containing `--capture` misses about 230 refreshes, because the PNG
conversion runs on the GPU completion thread. All other windows miss 0–6.

Stills at frame 900, TAAU 2× → 4×: with camera motion only, the moving centipede
foe smears into a streak and the fighter's limbs and sparks blur. With
per-object motion, each centipede segment and the fighter's weapon stay
crisp. Turning and limb swing still rely on history clipping, as in WebGL,
because motion is translation only.

## WebGL pass parity

Each pass reads the same inputs as its WebGL counterpart, from the shared
framebuffer. Only the shaders are native. Iterate on the iPhone Duo simulator:
Metal runs there and `--capture N` writes to the app container. `addPresentedHandler`
does not exist in the simulator SDK, so the pacing lines read zero there.
Time every pass on the device.

### Colour grade, vignette and grain

- Grade: `fb.gradeLUT` (256 or 512 entries per channel) and `fb.gradeSat`, sent
  only when the table changes (the signature from WebGL's `setGrade`). It is
  applied per pixel at the end of the world shader as `enh-port.ts` does:
  0–255 (or 0–511) steps, saturation, then the table, with lit energy above
  white kept as headroom.
- Vignette and grain: `fb.gpuPost` (Little Fire's `postSettings()`). They run in
  the finish pass after TAA, in display-encoded values, with the
  `POST_FINISH_GLSL` formulas. Grain holds one value per game pixel at any
  Crisp. The HUD draws after them. The native fixture no longer turns grain off,
  matching the phone default.
- Bloom strength follows `fb.gpuPost.bloom` (0.45 at Little Fire's night value).

### Sky and billboards

- Sky: `fb.recordSky` (top, horizon, horizon row, dither) and `fb.skyClouds`, in
  u[75…77]. A fullscreen pass at the start of the scene pass ports
  `SKY_DOME_GLSL` and `ENH_SKY_FS`: the row gradient with the 4×4 dither, stars
  fixed to directions, sun and moon scatter, the disc, and the cloud deck, then
  the grade. It writes no depth or motion, so TAA reprojects it with the camera.
  WebGL's glow target is added as headroom above white, which the native bloom
  picks up. `--flat-sky` is the control (the old clear colour). The default
  Little Fire camera shows only a strip of sky; `--cozy-night` shows the most.
- Billboards: `fb.gpuBillboards` (fireflies, embers, wisps, projectile glows),
  three float4 per sprite, expanded to camera-facing quads in the vertex shader
  with the TAA jitter. They draw last in the scene pass with depth test, no
  depth write and alpha blend, as `BILLBOARD_FS` does. Glow lifts the sprite
  above white instead of writing a separate glow target.
- Reactive mask: sprites have no motion of their own, so they add 2 to the
  motion target's alpha (alpha-only write, additive blend), keeping the surface
  motion underneath. The TAA resolve reads alpha mod 2 for "has motion" and
  leans at least 55% on the current frame where the mark is set, so sprites
  don't smear.

### Ray-traced reflections and water foam

WebGL does reflections (SSR) and foam in its composite pass, from a normal and
material G-buffer. The native build has no G-buffer. It uses the GPU's ray
tracing hardware instead, from inside the world shader, so neither effect is
limited to what is on screen.

- Scene (`NativeRayScene.swift`): one primitive acceleration structure per
  terrain chunk and per resident mesh, built once when it arrives (a compute
  pass pulls the positions out of the raster records). The dynamic triangles get
  one rebuilt each frame. An instance structure over all of them is also rebuilt
  each frame, with each mesh instance's transform. Grass, the river surface and
  sway bending are left out. A material table, indexed by the hit's instance id,
  holds each instance's Metal 3 GPU address of its own triangle records, so a
  hit reads colour, emission and lighting flags from the buffers the raster
  passes draw.
- Reflections: on the river and on puddles, with `comp.ts`'s Fresnel (water
  from 0.5, wet ground from 0.28) and 0.78 mix. A hit is lit as the world shader
  lights it, minus shadows, and fogged by its view depth. A miss returns the sky
  (gradient, scatter, clouds). WebGL falls back to the sky only where SSR leaves
  the screen.
- Foam (`fb.waterFoam`): eight level rays from one unit above the water find
  banks, rocks, posts and legs within 12 units. Then come `comp.ts`'s lapping
  bands, drifting noise and lit-water colour. Little Fire skips its per-tile
  foam on the GPU path, so the native river had none before this.
- `device.supportsRaytracing` and `supportsRaytracingFromRender` must both be
  true. The shaders compile with `NATIVE_RT` 0 or 1. `--no-rt` is the control:
  the old horizon-tinted river and puddles. The iPhone Duo simulator reports no
  ray tracing, so test this on the device.

On the Duo at 120 Hz (Night 8, TAA 1×), GPU p95 was 4.7–4.9 ms with ray tracing
and 5.3–5.5 ms with `--no-rt`, so the cost is within run-to-run noise. A storm
with wet ground measured 5.1 ms. Each run had 175–194 instances and 0–2 missed
refreshes. Before this, the river nearly vanished into the night ground. With
ray tracing it mirrors the night sky, and foam traces both banks.

### Ray-traced AO, GI and sky light

WebGL lights its ambient with screen-space GTAO and SSGI. GTAO's bent normal
looks up the sky; SSGI's bounce comes from what is on screen. Here every lit
surface traces two cosine-weighted hemisphere rays a frame, up to 24 units,
against the same scene as the reflections, and a denoiser (below) turns that
into a smooth result.

- Directions come from WebGL's 64×64 blue-noise tile (`blue-noise.ts`, sent
  through the JS bundle into an RG8 texture), stepped each frame by the R2
  sequence. The leftover grain is fine and even, which TAA removes, rather than
  blotchy.
- AO: a hit closer than 3–14 units blocks the game's hemisphere ambient, at 85%
  strength. The screen-space AO pass is skipped while this runs.
- GI: each blocking hit returns its own light (lit as the world shader lights
  it, without shadows), scaled like `comp.ts` (× 0.34 × `fb.gpuPost.gi`).
- Sky: open rays return the sky in their direction (gradient, scatter, clouds),
  normalised so the zenith matches the game's ambient, and that makes up half
  the ambient. Brightness stays art-directed; colour and direction come from
  the sky. A traced miss is the sky in that direction, so the bent normal that
  WebGL needs to approximate this has no job here.
- Trees sway in the vertex shader but are traced unbent. Instances the raster
  bends are tagged in the material table, and AO and GI rays ignore them within
  3 units, so a canopy doesn't occlude itself.
- `--no-rt-gi` is the control: hemisphere ambient plus the screen-space AO pass.

Two rays a pixel are far too few for TAA alone. TAA keeps at least 10% of each
new frame and clips its history to the neighbourhood, so it averages about 20
samples and leaves visible grain. The rays therefore run in their own passes,
on a half-resolution grid, and are denoised before shading uses them:

1. Trace: rebuild the position and face normal from the depth buffer and trace
   the rays (`nativeGITrace`).
2. Temporal: reproject along the motion vectors (or the camera, for static
   surfaces), reject on a depth mismatch, and average over up to 32 frames.
   The frame count goes in a second target (`nativeGITemporal`).
3. Spatial: two à-trous passes (5×5 taps, 1 then 2 texels apart; twice as wide
   for pixels younger than 4 frames). A tap counts by how close it lies to the
   centre pixel's plane, so the blur stops at edges (`nativeGIFilter`).

The world shader samples the next frame's result where the surface was last
frame, and falls back to plain ambient where the depth there doesn't match. The
denoiser needs TAA. Unlit surfaces (the ring, particles, ground decals) take no
ambient, so they read black in the `gi` view.

On the Duo at night, TAA 1×, GPU p95 was 4.55 ms without GI, 5.27 ms with GI at
half resolution, and 6.4 ms at full resolution (`--gi-full`). The two looked
the same.

### Depth of field

The close-ups (GEAR, a trade, the cozy fire) set `fb.focus`, and native renders
the same tilt-shift depth of field as WebGL's `dof.ts`. A band round the
subject stays sharp, and the ground nearer the camera and the world beyond
soften, so the scene reads as a miniature. It runs over TAA's resolved frame:

1. Blur amount at half res, raised by the near-field spill: a blurred object
   right in front of the camera spreads over what lies behind it
   (`nativeDOFCoc`, two rings of 8 depth taps).
2. A separable 9-tap Gaussian at half res, each tap weighted by its own blur
   amount, so the sharp subject never bleeds into the soft background
   (`nativeDOF`, two passes).
3. The finish pass mixes the sharp frame toward the soft one (at most two
   thirds) and lifts saturation and contrast a little, before vignette and grain.

`--no-dof` turns it off. `--focus DIST` forces a focus at that view depth.
With the spill at half res, the cozy close-up's GPU p95 went from 5.32 ms to
6.45 ms. Computing it per output pixel cost 4.7 ms. Needs TAA.

### Wide bloom and traced point shadows

- Wide bloom: when the game sets `fb.bloomWide` (Little Fire: 0.35 by day to
  0.8 at night), the half-res bloom is blurred again at quarter res and added
  at that weight, as in `comp.ts`, for a soft halo round fires and sparks.
  `--no-bloom-wide` turns it off. It cost nothing measurable.
- Shadow maps themselves cost about 0.05 ms at night (4.87–4.93 ms vs
  4.81–4.86 ms with `--no-directional-shadows --no-point-shadows`).

### Traced shadows and bent trees

With ray tracing, lit surfaces trace their shadows instead of reading the
maps. That covers the sun or moon and every point light, not just the
campfire. Each light gets one any-hit ray per pixel (`rtOccluded`: the
traversal stops at the first hit, and nothing is shaded):

- The sun is a disc about 1.4° across. Each point light is a ball 1.5 units
  across, and its ray stops 8 units short so its own torch doesn't block it.
- Ray directions come from the blue-noise tile, stepped by R2 each frame,
  so TAA averages them into soft penumbrae.
- The maps stay for the fog march (6–12 lookups per pixel, where a lookup
  is much cheaper than a ray) and for devices without ray tracing.
  `--no-rt-shadows` goes back to the maps.

Trees sway in their vertex shader, so a tree traced from its resting pose
casts a still shadow under a moving canopy. Each frame,
`nativeExtractBent` bends every swaying instance's triangles exactly as
`nativeBentPlace` does, into one structure with a geometry per instance.
The structure is refit while the set of instances keeps its shape, and
rebuilt when it changes (about 1 frame in 5). The bent instances share one
instance placed last in the table, so a hit finds its material at
`instance_id + geometry_id`. GI, reflections and shadows all see the bent
trees. `--no-rt-bend` traces them unbent, as kind 2.

Per-pass timers (below) at night, thermal state 2, 80 bent trees: traced
shadows add 0.47 ms to the scene pass (1.30 → 1.77 ms), and bending adds
0.47 ms of build/refit.

### Grass under wakes

The grass vertex shader takes the wakes too, as `grass.ts` does: blades part
radially, lean along a mover's velocity and flatten underfoot (up to 5 units
within 11 of the centre). The wakes are now sent whenever there are any,
not only when the mist is thick enough to march.

### Quality tiers

`--quality low|balanced|high` (default high) uses the WebGL arcade's tier
names. Each feature has a minimum tier, and the `--no-…` flags still switch
single features off.

| Tier | Adds | GPU p95, Night 8, TAA 1×, thermal 2 |
|---|---|---|
| low | raster passes: shadow maps, screen-space AO, fog, bloom | 3.28 ms |
| balanced | ray-traced reflections, foam and denoised GI; depth of field; wide bloom | 5.55 ms |
| high | traced shadows for every light, with bent trees | 6.47 ms |

Resources are allocated for the starting tier. `--adaptive-quality` steps
down one tier while the phone reports thermal state serious or worse, and
back up after 20 s cooler, never above the starting tier. The report line
shows the current tier.

### Per-pass GPU timers

`--gpu-timers` adds a stage-boundary timestamp at the start and end of each
pass (`NativeGPUTimers`) and reports the average ms per frame per pass. On a
tile-based GPU the next pass's vertex work overlaps this one's fragments, so
each pass is charged only the time it adds past the latest end so far. The
charges then add up to the frame, which is calibrated against the command
buffer's own GPU time. Night 8, TAA 1×, thermal 2:

| Pass | ms/frame |
|---|---|
| scene | 1.77 (1.30 with shadow maps) |
| finish (output size, HUD) | 0.85 |
| gi | 0.53 |
| rt build (bent trees) | 0.46 |
| rt top | 0.39 |
| point map | 0.35 |
| fog | 0.34 |
| sun map | 0.19 |
| taa | 0.14 |
| bloom | 0.07 |

### Pass views

`--view NAME` replaces the frame with one pass. The post passes, sky and
billboards are off in a view; TAA keeps accumulating. The views:

| View | Shows |
|---|---|
| `final` | the normal frame |
| `ao` | traced ambient visibility |
| `gi` | denoised indirect light: bounce plus sky (× 2) |
| `gi-raw` | the same before denoising, one frame of rays |
| `reflect` | reflection colour × its weight |
| `foam` | the foam mask (water tinted blue) |
| `albedo` | surface colour after marks and wetness |
| `normal` | shading normal |
| `light` | total light (× 0.5) |

`--view-cycle` steps through them every 3 s. `--capture-views` freezes the
simulation after a 5 s warm-up and writes `Documents/view-NAME.png` for each view,
one second apart. That gives the same frame in every pass, with TAA converged,
ready to compare or composite. `--freeze N` freezes the simulation at frame N on
its own. Captures show non-finite pixels in magenta and log how many there are.

## Cave benchmark (`--bench-cave`)

A scripted run for profiling: the hero walks from camp to the cavern mouth ("walk", sidestepping
whatever holds it up), goes in, and fights through with the cave bot (`caveBotStep` in
`shared/arcade/little-fire/autopilot.ts`) for 90 seconds ("cave"). The hero can't die and the fire
can't go out, so every run covers the same ground. At the end it logs a summary per phase and writes
it to `Documents/bench.txt`:

- frame rate, missed refreshes and present gaps (device only; the simulator has no present times)
- CPU frame p50/p95/p99, split into JS and upload/encode, and GPU p50/p95/p99
- mean JS spans (sim, terrain, props, actors, effects, HUD, blit)
- the slowest frame, broken down into its spans, the whole draw, packing, the sim loop and the
  bench bot's own time (kept out of the sim span)

Combine it with `--quality`, `--gpu-timers` and the other flags as usual.

## Sky lab (`--sky-lab`)

Launch with `--sky-lab` for A Little Fire's sky over an endless rippled mirror, through one day
(60 s per cycle; the slider scrubs). It compiles the native renderer's own shader source and draws
with its sky and water functions (`nativeSkyDetail`, `rtSky`, `nativeWaterSlope`), so it shows
what the game draws, reflections included. The day comes from the game code: `SkyTable.ts`
samples Little Fire's daylight, `rigSun` and the clearing's `skyTarget` into `SkyTable.json` when
`make-project.rb` runs. The camera faces the sun or moon until you drag; the pickers set cloud
cover (as the weathers' `SKY_COVER`) and wind (the water's chop). It runs in the simulator.

### Frame generation (`--sky-lab --frame-gen`)

The sky lab's mode picker compares 120 real frames a second, 60 real, and 60 real plus 60
generated by MetalFX frame interpolation (`MTLFXFrameInterpolator`, iOS 26+; the simulator has
no MetalFX and falls back to real frames). Each real frame renders colour, depth (near 1, far
5000, the sky at the far plane) and motion (pixels to where the point was in the previous real
frame). On the refresh before a real frame shows, the interpolator builds the in-between frame
from it and the frame before, then the real frame follows: one frame of extra latency. A pixel
HUD bar goes in the interpolator's UI texture so it is composited after interpolation. "Pan"
turns and drifts the camera. Run on a device and compare the panning water, stars and HUD bar
between "120 real" and "60 + gen"; the label shows real frames and refreshes per second.

### Frame generation in the game (`--frame-gen`, shelved)

The game (`NativeGameView.swift`) has the same path behind the `--frame-gen` launch flag, off by
default. While the frame rate is capped at 60 (the user's cap or the thermal one) and the panel
really refreshes at 120, the finished real frame goes to an offscreen target instead of the screen.
The HUD goes into its own texture, and the interpolation and its present go in a separate command
buffer so the perf overlay shows its GPU time ("+ gen"). The MTL chip shows real + generated a
second. The game's motion is a uv offset, scaled to pixels by the render size; depth is not reversed.

Shelved 2026-12-04 after testing on the iPhone Duo: at the resolved game size the interpolation
alone took about 24 ms p95, more than a real frame (about 18 ms). Real frames fell to about 30, so
60 real + 60 generated never held. When the phone is warm iOS also holds the panel at 60, which
halves a strict real/generated alternation; the game now only generates while refreshes come at 120.
The last test ran the interpolation at the render size (the depth buffer's size). Revisit on a
faster GPU, or if MetalFX gets cheaper.
