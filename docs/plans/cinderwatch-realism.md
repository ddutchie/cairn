# Cinderwatch Borrows — Realism Slices for the Arcade

Techniques borrowed from [cinderwatch](https://github.com/kevintngo/cinderwatch) (MIT), adapted to our CPU voxel painter. Reference clone lives outside the repo at `$TMPDIR/cinderwatch` (scratch only, never committed).

One commit per slice. Keep `shared/arcade/` pure TypeScript (no Electron, Node, DOM, or React Native imports). Every slice: unit tests in `mobile/src/games/`, `type-check:all`, `arcade:bench` no worse than main (little-fire ~9.2 ms avg), painter-call budget respected (workspace perf test < 200 calls).

| Slice | Scope | Status |
|---|---|---|
| 1 | Typed particle kinds on little-fire particles + cap + unit tests (shared `pixel/particles.ts` module deferred to slice 4) | done |
| 2 | Little-fire billboard flames, ground pools, typed embers/smoke/sparks, vignette + grain, deeper nights, daylight tile-breakup + sun grade, camera pullback | done |
| 3 | Debug freeze + day/dusk/night jump (KeyP/KeyN, tap phase label/bar) + headless screenshot harness (`scripts/arcade-play` + Playwright + system Chrome) | done |
| 4 | Grounding shadows via `drawGroundShadow` stippled fans (replaces screen-space blobs; terrain-conforming, z-buffered) | done |
| 5 | Forward per-tri N·L light rig in raster3d (`fb.setLights`), flat-shade opt-in for little-fire meshes, wire sun/fire/hero lights, drop `lightAt` multiplications | done |
| 6 | Shared 2D particle batch + workspace adoption (party, dust, rings) | done |
| 7 | Little-fire biome table refactor | done |
| 8 | Baked ground (flagstone, snow/dust cover, crease + contact AO, scorch decals) | done |
| 9 | PBR-lite: emissive + Blinn-Phong sun specular (water shine, crystal glow) | done |
| 10 | Dynamic GI sampling: sun-shadow raycast + baked AO for hero/enemies (probes/VXGI verdict) | done |
| 11 | Powder Run forward lighting: phase suns, lamp point lights, snow glint | done |
| 12 | Tideglass rig: decided against a sun cycle; wind, flora and set dressing instead | done |
| 13 | Glow buffer: per-pixel overflow/emissive byte written by `drawTri` (the "HDR" we lacked) | done |
| 14 | Post stage: quarter-res bloom from the glow buffer + per-tri height mist + per-tri phase grade + vignette/grain off the painter | done |
| 15 | Weather: rain/snow/ash drawn into the framebuffer (0 painter calls) + wet ground, driven by weather + zone + height | done |
| 16 | Wind sway on trees (`fb.swayX/Y/H` around `drawMesh`, height² bend) | done |
| 17 | Adopt post + weather in Powder Run and Tideglass | done |
| 18 | `LowPoly` mesh kit upgrades: `seg` (tapered limb between two points), vertex deform hook, centre-to-rim colour falloff, per-vertex sway weights | done |
| 19 | Procedural flora from the kit: tiered pines with ragged skirts, branching broadleaf, willow with hanging fronds (replaces the oak) | done |
| 20 | Cloth panels: ragged camp banners (little-fire) + lighthouse pennant (Tideglass) with sway | done |
| 21 | Part rigs: articulated hero/foes from parts with procedural walk/attack poses + shatter-into-parts on death | done |
| 22 | Combat feel: hit flash, knockback, hitstop + shake on kills (Reduce Motion gated), per-kind death styles for shatter | done |
| 23 | Build-in / crumble: camp and fire upgrades drop into place piece by piece with dust; loot drops as bouncing debris | done |
| 24 | Prop kit: graves, carts, bones, cobwebs, fences, wells, signposts, cairns, statues and swaying grass tufts as biome set dressing | done |
| 25 | Quadruped and hover rigs: wolf-style four-leg gait, wraith/wisp hover bob, for new or reworked foes | done |
| 26 | Ambient audio beds: fire crackle, gusting wind tied to sway wind, night tension drone (desktop + mobile) | done |
| 27 | Hemisphere ambient (sky-to-ground normal blend) + opposing fill light in forward `LightRig` | done |
| 28 | ACES filmic tone curve + 512-entry overbright LUT headroom + luminance-weighted shadow toe lift | done |
| 29 | Light-lit drifting patchy mist + dual-radius tight/wide bloom | done |
| 30 | Transient `LightFlashPool` (quadratic decay on magic impacts, kill shatter, fire feed, gem/trick score) | done |
| 31 | Water ripple normals + grazing sky Fresnel + baked wet riverbanks & glistening rain puddles | done |
| 32 | Fire-lit weather particles + atmospheric `dust` & twinkling `firefly` layers (0 painter calls) | done |
| 33 | 4×4 ordered Bayer dithering in sky/vignette + luma-weighted shadow grain | done |
| 34 | Combat ribbons (jagged magic bolts, melee cleave arc), lit smoke, conforming splats, biome flora/props (`charred`, `shroom`, `reeds`, `basalt`, `log`), slope strata & double-damped follow camera | done |
| 35 | Audio realism: tactile SFX micro pitch jitter (desktop + mobile), optional stereo panning & subtle room reverb | done |
| Fix | Object disappearance & clipping pass: LOD threshold & hero-prop `lod = undefined`, fire-pit stone elevation + Z-occluded flames, `drawBlobShadows` before `blitFB`, padded `sphereHidden`, Tideglass sea upward winding | done |
| 36 | Shared `WakeField` + interactive Z-buffered `GroundFog` (`evalMist` clearings/rim bunching, swirling ground wisps in `little-fire` & `tideglass`) | done |
| 37 | Reactive vegetation bending (`fb.swayZ` flatten, radial parting, damped spring recovery & combat waves on `tuft`, `reeds`, `flowers`, `web`, `sapling`) | done |
| 38 | 3D displacement snow trails (`SnowCarveTrail` raised berms, shadowed groove floor, landing craters & carve spray in `powder-run`) | done |
| 39 | Ground-conforming footprints (`FootprintTrail` on `PEAK` snow & `SHORE` sand for Wick + NPCs in `tideglass`; snow/mud/ash in `little-fire`) | done |

## Rearchitecture decision (locked)

**No full deferred renderer.** A G-buffer + light pass + shadow maps in the software rasterizer was evaluated and rejected: our painter is LDR with alpha-only blending (no HDR/bloom target for deferred to feed), per-frame fullscreen passes + shadow-depth re-renders risk the phone frame budget, and the look is already reachable forward. Revisit only if slice 5 + ground shadows leave a measurable gap.

**Yes to forward per-triangle N·L (slice 5).** Facts established from `shared/arcade/pixel/raster3d.ts`: winding is consistent-outward (backface culling relies on it: `if (!doubleSided && area >= 0) return`), `drawBox` already bakes per-face shades (top 1.0, ±y 0.84, ±x 0.72), `meshVoxels` bakes per-face shades into vertex colors (1.06 top … 0.72 south), and `drawTri` is the single choke point with world coords in hand. Plan: `fb.setLights({ambient, sunDir, sunCol, points[]})`, compute face normal by cross product in `drawTri`, flip toward viewer for double-sided tris, eval ambient + sun + ≤8 point lights with cinderwatch-style falloff (`I / (d² + k)`), specular skipped (facets too big; crystals keep tint boost). `meshFromModel` gains a flat-shade opt-in (drop baked directional shades) used only by little-fire; other raster3d games untouched (`fb.lights` null = legacy path exactly). `drawGroundShadow` (previously unused by any game) covers grounding so shadow maps stay out of scope.


Reference: `src/10-gfx.js` (Soup builder, lit material, detail textures), `src/20-post.js` (atmo/AO/mist/bloom/dof/comp/up passes), `src/29-biome.js` (BIOMES table, `lookOf`/`applyLook`/`updateBiomeLook`), `src/40-fx.js` (`SpriteBatch`, `DecalBatch`, `addFlame`, emitter pools, `lightFlash`), `src/41-weather.js` (one-draw instanced weather), `src/50-rig.js` (`PartBatch` instancing).

---

## Slice 1 — Typed particle batch (`shared/arcade/pixel/particles.ts`)

- [ ] **Pool**: fixed cap (~64), seeded `mulberry32`, spawn/update/draw, `clear()`, calm-aware (ambient types suppressed under Reduce Motion, gameplay types kept)
- [ ] **Types** (each 1–3 painter calls): `ember` (wobble rise, additive), `smoke` (grow + fade, alpha), `ring` (expanding ground-projected circle), `spark` (gravity streak), `glow` (soft additive dot), `tongue` (layered white→yellow→orange stacked circles with layered-sine flicker — the hot core)
- [ ] **Unit tests**: cap enforcement, TTL expiry, deterministic replay under fixed seed, calm suppression, per-type call-count ceiling
- [ ] **Verification**: `vitest`, `type-check:all`

## Slice 2 — Little-fire flames & combat FX on the batch

- [ ] Campfire + watchfire + wisp flames rebuilt as `tongue` + `glow` + `ember` spawners (flicker from layered sines, cinderwatch `addFlame` pattern: size/layers/embers/glow/on params)
- [ ] Night-wave hits: `spark` bursts + `ring` shockwaves; cannon/flash events from a small flash pool with quadratic decay (`lightFlash` pattern)
- [ ] Ember ambient around lit fires (suppressed in calm)
- [ ] **Verification**: regression tests (flame pool bounded, calm emits nothing ambient), `arcade:bench`, playtest `?g=little-fire` day + night

## Slice 3 — Debug freeze + phase jump + screenshot harness

- [x] Sim `frozen` flag (KeyP / tap phase label), `cyclePhase()` day→dusk→night (KeyN / tap cycle bar while frozen), FROZEN badge in HUD
- [x] Headless screenshot loop: `arcade:play` serve + Playwright + system Chrome, start game, freeze, step phases, capture day/dusk/night
- [x] **Verification**: unit tests (freeze halts clock, phase jumps daylight, tap zones), type-check, bench

## Slice 4 — Grounding shadows via `drawGroundShadow`

- [x] Terrain-conforming stippled shadow fans under hero, foes, NPCs, tent, pit, trees, rocks, torches; radially pushed away from the nearest lit fire at night, down-sun by day (replaces screen-space blob circles, fixing the blob-on-canopy artifact)
- [x] **Verification**: render smoke tests, `arcade:bench` (~10.9 ms), day/night screenshot review (fireflies, pools, vignette confirmed in frame)

## Slice 5 — Forward per-tri N·L light rig (done)

- [x] `fb.setLights({ambient, sunDir, sunCol, points[]})`; face normal by cross product in `drawTri`, flip toward viewer for double-sided tris; eval ambient + sun + ≤8 point lights with `(1 - d/range)^1.5` falloff (close to the old `^1.6` curve, no `pow()` per light); no specular v1 (crystals keep tint boost)
- [x] `meshFromModel(flat)` + `LowPoly(flat)` + `drawBox(flat)` opt-ins for little-fire (drop baked directional shades); other raster3d games untouched (`fb.lights` null = legacy path exactly)
- [x] Sun + main fire + nearest 3 NPC fires + nearest 3 torches + hero aura as rig points (capped at 8); `lightAt` removed, base colors passed in; hash soil variation kept; screen-space pools kept as hot-core wash
- [x] Enemy readability floor as flat pre-light tint (1.25, 2.2 on hit flash); hero 1.1
- [x] Perf: per-cell `litAt` for terrain/water (halves terrain evals), early backface reject for single-sided tris (same area test as the rasterizer, just earlier), depth gate (z > 420 → sun-only, ≥77% fogged anyway). Bench `--jitless` 10.95 → ~14.6 ms avg (+33% JS time) with painter calls 321 → 203 (−37% native bridge calls, the real device bottleneck); harness JIT draw stays ~2 ms, fits the 30 fps budget. Accepted: the interpreter amplifies all JS ~13×, lighting included — fewer, not cheaper, ops is the only lever left (per-mesh lighting would kill the facets).
- [x] Exposure fix: rig day total trimmed to ~1.0 on sun-facing slopes (was ~1.12, clipped the tent roof slope to white); tent cream softened (`top` mix 0.25 → 0.12, `topAt` 0.45 → 0.6)
- [x] Travelling sun (follow-up): high white noon → low amber dusk (warmth ramps the whole dusk span, ambient picks up a dusk kiss) → dim blue moonlight; shadows stretch up to 3.5× as the sun drops; `setPhase` jumps to phase middles (was landing frozen dusk on the daylight-1.0 boundary, so dusk inspected identical to day)
- [x] Orbital bodies: sun rises east → culminates → sets west on a tilted camera-side plane; moon owns the night on the same road; one directional slot handed sun→moon across the dawn blend (and back at nightfall where both sit near-horizon and dim, so the swap is invisible); shadow fans point away from the live body; nightfall eased 0.35→0.16 over 4% of the cycle (was a single-frame snap); starkness via crushed night floor (ambient ×0.42+0.13·day, dimmer moon) + hotter fire cores (1.25→1.4)
- [x] **Verification**: raster3d unit tests (legacy path, sun response, falloff, 8-light cap, flat mode), rigSun unit tests (noon/dusk/night values, east-rise vs west-set at equal brightness, per-real-frame continuity sweep, nightfall ease), noon/dusk/dawn rig integration test, 287/287 game tests green, `type-check:all` clean, bench ~14.2 ms (orbital math is once-per-frame), day/dusk/night screenshot review

## Slice 6 — Shared 2D particle batch + workspace adoption (done)

- [x] `shared/arcade/pixel/particles.ts`: seeded `ParticleBatch` (spark/puff/confetti/ring/mote, cap 96, calm-gated spawn at call sites, one painter call per particle)
- [x] Workspace adoption: swish `sparks` array → batch (plus splash ring at the bin), cairn seat/topple dust → puffs, party confetti loop → batch on celebrate (+ ground ring), manager stir/peek door dust, sunbeam motes → ambient mote spawns. Steam/bubbles/printing stay prop-attached (out of scope)
- [x] Little-fire keeps its own 3D particle path (voxel/box kinds through the rasterizer); the shared module is 2D billboards and a migration would buy no visual change
- [x] **Verification**: 5 batch unit tests (cap, TTL, determinism, draw-call ceiling, ring growth), workspace calm test (no sparks/puffs/rings when calm, confetti still lands), 110/110 workspace tests green, perf test < 200 calls, `arcade:bench` workspace ~0.06 ms, party-FX screenshot review

## Slice 7 — Little-fire biome table refactor (done)

- [x] `shared/arcade/little-fire/biomes.ts`: one `BIOMES` table per `TerrainZone` (day/dusk/night sky + horizon, sun/ambient tints, zone water, foe readability floor) + `ZONE_SOIL` triplets and road browns; bake and renderer agree by construction
- [x] Renderer: eased sky state lerps toward the hero's biome each frame (no border pops), rig sun/ambient tinted per biome (cool cavern, warm crags), water base read from the bake with foam derived from it, foe tint floor per enemy zone
- [x] Investigated the suspected zone-circle overlap (brown cells in the ruins): it is the dirt road to the NPC fire, not a zone bug — circles are quadrant-separated. No separation fix needed
- [x] **Verification**: table unit tests (coverage, valid hex, endpoint skies, ease converges without overshoot), bake water-base test, 125/125 little-fire + workspace tests green, cavern-vs-crags screenshot review

## Slice 8 — Baked ground + AO (done)

- [x] `shared/arcade/little-fire/ground.ts`: whole 76×76 static grid baked once per seed (base colours incl. soil variation, flagstone voronoi in ruins/cavern, snow/dust cover on high cells, crease AO from the height Laplacian + contact AO under trees/rocks/tent/fires/NPC fires); frame loop does cache reads + dynamic scorch only
- [x] Scorch decals with TTL (`sim.scorches`, cap 12, magic kills scorch the earth, fades over the last 300 ticks), verified by pixel-diff before/after
- [x] AO folded in here per the contact-shadow question: creases darken valleys/riverbeds, prop contact grounds trees and the tent; torches stay dynamic (player-planted, no bake). Wood grain dropped: the voxel log models already carry stripe colours, the equivalent at our res
- [x] Perf: per-frame avg 14.6 → ~13.5 ms (zone/hash/path branching moved to bake); one-time bake ~59 ms jitless at game open, Space-press stays hitch-free (seed-keyed cache)
- [x] **Verification**: 6 bake unit tests (determinism, crease darkening, contact AO, snow line, flagstone variance, bounds), scorch sim tests (cap, TTL, magic-kill marks / melee does not), 294/294 game tests green, `type-check:all` clean, camp/ruins/crags/scorch screenshot review (found: ruins-centre cells show crag palette — pre-existing zone-circle overlap in `zoneAt`, NOT the bake; queued for slice 7)

## Slice 11 — Powder Run forward lighting (done)

- [x] `updatePowderRig`: per-phase static sun (high white noon, low amber west dusk / east dawn, dim blue moon) + nearest 3 lamp point lights at dusk/night (range 130) + rider readability aura. No orbit/easing needed — runs are discrete levels with a fixed sky each
- [x] Flat mesh opt-ins (`meshFromModel` + LowPoly builders), pipe/deck `wallShade` retired in favour of real N·L facets, broad snow glint (1.0/8), gold-rail glints, glowing lamp heads (`drawBox` gains `emit`), emissive gems (0.45), ground-shadow fans bypass the rig like little-fire's
- [x] **Verification**: rig unit test (noon high/white, dusk low-west vs dawn high-east, night dim blue + lamps on / day off, night darker), existing tests green, bench 3.6 → ~4.1 ms, day/dusk/night/dawn ride screenshots

## Slice 12 — Tideglass rig (decided 2026-11-26)

- [x] **Call: no time-of-day sun.** Tideglass's phases are weather (calm, wind, squall, ebb), and its mountain is baked with a fixed sun in `mesh.ts`. A forward rig would mean un-baking the chunks, at the cost of the 13.6 ms budget, for a cycle the game doesn't have. Weather already carries the mood (phase grade, mist, rain, lamp glow).
- [x] **Call: wind instead.** Pines bend with the phase (`TG_WIND`: calm −0.6 … squall −3) through the slice 16 sway, with per-vertex weights from the flora kit.
- [x] **Call: trees by altitude.** The slice 19 flora with baked shade (`getFlora(true)`): tiered pines up high, broadleaf through the forest belt (45%), willows on the shore. Placement is unchanged (notes still grow pines).
- [x] **Call: set dressing.** Dune grass across the shore and forest (it sways) and sparse stone cairns up high, via `propMesh(kind, v, baked)`. Render-only and off the trail. Bench 13.6 → 13.8 ms.
- [x] **Wayfinder island stage (2026-11-26):** kept the baked lighting, and added the round-2 kit on top. That's a colour grade per biome (`STAGE_GRADE`, moonlit `LOST_GRADE`), snow on tundra and ash and embers on volcano through `WeatherFx` (rain stays the sea renderer's storm overlay), bloom and vignette following the Visual effects settings, and wind sway on trees, bushes and tufts (`STAGE_WIND`, doubled with a storm near). The volcano's mossy band is dusted with ash on the stage. Bench 14.3 → 15.8 ms.
- [x] Wayfinder island stage: evaluated, NOT porting the forward rig. Its scrolling `IslandBake` (per-island sun side, baked N·L grids) is load-bearing for perf, and the fixed per-island sun side is a deliberate feature.

## Slice 9 — PBR-lite: emissive + sun specular (done)


- [x] `LitRGB` gains sun-coloured spec channels; `drawTri` takes `pre: LitRGB | null` + `emit`/`spec`/`shin`; `litAt` evaluates a Blinn-Phong sun glint (sun-only — fire shimmer on water stays screen-space, point-spec skipped); `drawMesh` forwards all three
- [x] Water: sun glint (strength 1.0, shin 6) via the per-cell `litAt` path — noon sheen verified live (`sr=0.189` at the noon rig); amber at dusk automatically via rig sun colour
- [x] Crystals: emissive 0.55 (unlit teal glow readable in the dark) + tight sun sparkle (1.0/42), replacing the old 1.3× tint hack; nearest crystal cluster throws a dim teal point light (range 130) so the glow reads as emitted light (torch slots trimmed 3→2 to hold the 8-light cap)
- [x] Explicitly out of scope: metalness/roughness maps, IBL, point-light specular, normal-mapped detail (facets are the detail)
- [x] **Verification**: 4 new raster3d tests (legacy ignores emit/spec, emissive adds in dark, glint only on facing facets, `drawMesh` forwards emit), 298/298 game tests green, `type-check:all` clean, bench ~14.3 ms (spec is sun-only + flagged tris), river/cavern day/night screenshot review

## Slice 10 — Dynamic GI sampling, probes/VXGI verdict (done)

- [x] Verdict: VXGI is a no (per-tri cone tracing on a CPU interpreter would be seconds per frame); full light probes are redundant (static world already bakes AO; only hero/enemies move). Implemented the equivalent for dynamics instead
- [x] `sunVisibility()` pure march: 12–140u ray toward the sun, 0.25 when terrain blocks it; threaded through `litAt`/`drawTri`/`drawMesh` as `sunMul` (sun term only — fire/ambient untouched)
- [x] Hero + enemies sample baked AO (`aoAt`) into their tint and `sunExposure` into `sunMul`: characters darken in canyon shadow and under canopy, stay readable via hit-flash and foe floors. Verified live: 1 → 0.25 walking east off the cavern rim at dusk
- [x] **Verification**: march unit tests (open stays lit, ridge shadows low sun, overhead clears), 310/310 game tests green, dusk lit-side vs shadow-side screenshot review

---

## Round 2 — closing the gap (slices 13–17)

**Why the look still trails cinderwatch:** we ported its *lighting* (slices 5–11) but not its *image* stage. Most of cinderwatch's mood comes from `20-post.js` (atmo, mist, bloom, comp/grade) and `41-weather.js`. We rejected deferred rendering because there was no HDR target to feed; that objection only blocks a G-buffer, not a post stage. So: **no renderer rewrite, one targeted rework** — a glow buffer plus a single post pass at the end of the frame.

**Budget rules for round 2:** `fbSizeFor` caps the buffer at ~48k px. The post pass is one loop over `buf32` (mist + LUT) plus a 12k-px quarter-res bloom; target ≤ 1.5 ms jitless added on little-fire. Every effect is opt-in per game (`fb.post = null` keeps today's path exactly, like `fb.lights`). Calm / Reduce Motion turns off weather motion and bloom pulsing, not the grade.

### Slice 13 — Glow buffer (done)
- [x] `Framebuffer3D.glow` (opt-in via `enableGlow`, kept across `ensureFB` resizes, cleared in `clearSky`). Rig-path tris write `glowOf()`: 1.5× the brightest channel's overflow past 255 plus `emit × peak(base)`, attenuated by the tri's fog. Occluders write 0. Separate inner loop, so glow-off games pay nothing
- [x] `glowPaint` for rig-bypassing emissive paint (wisps 140/230, magic bolts 220); `splatGlow()` max-blends a soft disc for 2D-painted sources (campfire + NPC fire cores, scaled by heat)
- [x] Sources covered so far: fire cores, wisps, magic bolts, crystals (emit 0.55), sun glint on water (overflow), anything the rig pushes past white. Torch/lamp heads still pending (torches are painted 2D; add splats in slice 14 if bloom shows the gap)
- [x] **Verification**: 5 glow unit tests (glowOf maths, off by default, legacy path writes none, rgba identical with glow on/off, occlusion, glowPaint, splat falloff + max-blend, clear, resize keeps glow), 173/173 game tests green, `type-check:all` clean, bench jitless 233×339 13.9 → 14.7 ms (+0.8 ms, painter calls unchanged at 203). Nothing visible yet: slice 14 consumes the buffer

### Slice 14 — Post stage (done)
- [x] `shared/arcade/pixel/post.ts` `PostFx(scale)`: bloom on a quarter-res grid (half-res supported: `PostFx(2)`, costs ~5 ms more jitless). Sources are the glow buffer (one sample per cell, coloured by the pixel) and `addBloom` for the 2D-painted flames. Blur and upsample are limited to the lit cells' bounding box, and dark quads are skipped, so cost follows the lit area
- [x] Grade and mist moved INTO the rasterizer, per tri (`fb.gradeLUT` + `gradeSat`, `fb.mist`): tris are flat-coloured, so this equals a per-pixel pass. The per-pixel versions measured 4.7 + 4.5 ms jitless and were dropped. 1D lift/gamma/gain curves + saturation instead of a 3D LUT; `phaseGrade(day, warm)` drives it (warm dusk, cool desaturated night); `clearSky` grades the sky too. Mist tops out at hero ground + 1, so it pools in valleys and the riverbed
- [x] Vignette (edge spans only) + grain dots run on the framebuffer; the painter `drawGrade` and the stacked fire-halo circles are gone (the bloom is the halo)
- [x] Tuning: bloom toned down after the first review ("a little extreme"): strength 0.45–0.8 by darkness, fire sources 0.2–0.65; `glowOf` overflow threshold raised 255 → 275 so sunlit slopes nudging white don't bloom
- [x] **Verification**: 7 post tests (identity curves, no-op without glow, bloom falloff at half and quarter, grid cleared per frame, glow colour carries, vignette corners vs centre, per-tri mist above/below top, sky grade), 224/224 pixel + game tests green, `type-check:all` clean, day/dusk/night screenshot review. Bench jitless 233×339: 14.7 → 17.8 ms, painter calls 203 → 70 (−65%, the device bottleneck). Same trade as slice 5, accepted

### Slice 15 — Weather (done)
- [x] `shared/arcade/pixel/weather.ts` `WeatherFx(cap, seed)`: pooled rain streaks (slanted by wind, near drops longer and brighter), snow flakes (sway), drifting ash (30% hot embers that write the glow buffer and bloom). Drawn straight into `fb.buf32` before post, so **0 painter calls**; replaces little-fire's 22 painter rain lines. Stepped per sim tick (max 4 catch-up), prefilled on a type change so weather arrives at once
- [x] Little-fire `pickWeather(weather, zone, height)`: squall → rain, or snow above the snow line (19); crags → ash (more in a breeze); calm or not playing → none
- [x] Ground response: `wet` soaks in over ~400 ticks of squall and dries over ~1200; land cells darken up to 22% and pick up a soft sun sheen (spec 0.35 × wet). A per-cell scalar instead of a re-bake: no measurable cost
- [x] **Verification**: 4 weather tests (cap/intensity/prefill, determinism, none paints nothing, ember glow) + pick test, 83/83 pixel + little-fire tests, `type-check:all`, bench 17.8 ms clear weather (unchanged), dusk squall screenshot review

### Slice 16 — Wind sway (done)
- [x] `Framebuffer3D.swayX/swayY/swayH`: set around `drawMesh` calls (like `glowPaint`); each vertex shifts by sway × (height / swayH)², so roots stay planted and crowns bend. Zero sway takes the exact old path. No per-vertex weights stored on `Mesh3D`: height is the weight
- [x] Little-fire trees: rolling gust wave across the forest (position-phased) + quick flutter, amplitude from `treeWind(weather)` (clear 0.7, breeze 2, squall 3.2 world units). Off in calm. Flames were already swaying 2D billboards; grass tufts are boxes (left static)
- [x] **Verification**: sway test (zero = static, base ≤ 1 px, crown bends), 84/84 tests, `type-check:all`, bench 17.8 → 18.4 ms

### Slice 17 — Spread
- [x] **17a Powder Run**: glow buffer + `PostFx(4)` bloom (emissive lamp heads and gems only: `fb.glowFloor = Infinity`, since snow glint overflows everywhere and washed the pipe white), per-sky `POWDER_GRADE` (crisp noon, warm dusk, cool night, rosy dawn), soft vignette, `WeatherFx` snow replacing 18–26 painter flakes (thicker at night, slanting with the rider's carve). Bench 4.3 → 5.9 ms jitless, painter calls 82 → 64. Shared fix: vignette darkening capped at 55% (corners went fully black, a TV frame on bright snow)
- [x] **17b Tideglass** (no rig yet, so the parts that do not need one): glow buffer with `glowPaint` on the lighthouse beam (200), shards (170) and gears (70) → bloom; per-phase `TG_GRADE` (bright calm, golden wind, steely desaturated squall, violet ebb); per-tri sea mist below z 8 (`TG_MIST` 0.1 calm → 0.38 squall); squall rain via `WeatherFx` replacing 28 painter lines; vignette. Bench 11.3 → 13.4 ms jitless, painter calls unchanged at 45 in the bench's calm phase. Calm/squall/ebb screenshot review
- [ ] Tideglass rig (slice 12) stays parked on the day-cycle question; post, mist and weather now give its phases most of the mood a rig would

**Order and cost:** 13 → 14 gives most of the visible win; stop there if usage is tight. 15 and 16 are independent of each other and can run in parallel sessions after 14. Each slice is one commit with the usual gates (vitest, `type-check:all`, `arcade:bench`, painter-call budget).

## Player settings (done)

- [x] `shared/arcade/pixel/fx-settings.ts`: `ArcadeFx { vignette: off | soft | strong, bloom, grain, weather }`, read each frame by little-fire, Powder Run and Tideglass (`vignetteFor(base)`: soft = 45% of the tuned strength, the new default after "the vignette feels quite stark"). Desktop: `ArcadeFxPopover` beside Mute (saved in `storage` as `arcadeFx`). Mobile: a Visual effects toolbar menu in `PixelGameRoute` (saved in the meta table as `arcade_fx`). Calm still overrides
- [x] **Verification**: parse/fallback + vignette-level tests, 138/138 arcade tests, `type-check:all` clean, mobile `tsc` adds no errors (one pre-existing error in `powder-run.test.ts`), lint clean. Not yet checked: the desktop popover in the running app, the mobile menu on a device

## Round 3 — meshes (slices 18–21, from the second cinderwatch pass)

**What the second pass found:** cinderwatch's look leans as much on *geometry* as on lighting. Its props and flora are built from a few primitives (`gCyl`, `gIco`, `gOct`, `seg`, `ribbon`) through a soup builder that takes per-shape `deform`, `cf` (colour falloff) and `swayf` (sway weight) callbacks (`10-gfx.js`, `32-props.js`, `33-flora.js`). Characters are part rigs: a kit of `PartBatch` parts (pelvis, torso, head, upper and lower limbs) posed every frame by `rigHuman` with stride, lean, twist and eased attack arcs, and `shatter()` turns a dying rig into debris parts (`50-rig.js`, `51-bestiary.js`).

**What we already have:** `LowPoly` (`pixel/lowpoly.ts`) has `column` (cylinder/cone with lean), `blob` (icosphere) and `frond` (ribbon), with LOD and flat-shade support. So no new builder, just the missing hooks. Our trees and characters are voxel models (`meshFromModel`) with whole-mesh `drawMeshPose`.

**CPU budget rule for round 3:** tris are the cost. Every new mesh ships a LOD (`Mesh3D.lod`), and each slice reports tri count per frame next to the bench. Target: little-fire scene tris no more than +25%.

### Slice 18 — Kit upgrades (done)
- [x] `LowPoly.seg(a, b, r0, r1, sides, style, opts)`: tapered column between any two points (orthonormal ring basis around the axis), cone tip when r1 = 0, cap otherwise
- [x] `ShapeOpts { deform, falloff, sway }` on `seg`, `column`, `blob` and `frond`, plus `shape(opts, fn)` to apply them to a hand-built group. Deform runs per vertex before the face normal, falloff darkens at the face centre (0.62 + 0.38·f), sway is stored per vertex
- [x] `Mesh3D.sway?: Float32Array` (3 per tri, carried into the LOD); `drawMesh` uses it instead of the height² rule when present. Meshes built without hooks get no array, and the RNG order is unchanged
- [x] **Verification**: 5 kit tests (seg geometry + caps, deform, falloff, sway arrays incl. LOD, weight-0 tris stay put under wind, same-seed determinism), 136/136 arcade tests, `type-check:all`, bench unchanged (nothing uses the hooks yet)

### Slice 19 — Procedural flora (done)
- [x] `little-fire/flora.ts` `getFlora()` (fixed seed, built once): 4 pines (bark `seg` + 5 tiered 7-sided cones; the `deform` hook raggeds and droops each hem by angle, `falloff` darkens toward the trunk, sway grows with radius and tier height), 4 broadleaf (trunk + 3 forked limbs each ending in a leaf clump plus a crown clump; one autumn-toned), 3 willows (bent 3-segment trunk, 2 flattened canopies, 5 hanging strands each with the highest sway)
- [x] `speciesFor(kind, zone, riverDist)`: pines in the crags and cavern, willows in the hollow and within 70 units of the river, broadleaf elsewhere; birches stay birches. The renderer caches each tree's mesh by id (cleared when the world seed changes). Sim untouched: chop, stump, sapling and see-through stipple work as before
- [x] Sway now comes from the per-vertex weights (slice 18), so trunks stay rooted and strands swing
- [x] **Verification**: 4 flora tests (≤ 1.35× the old oak's tris, LOD ≤ 40%, rooted lowest vertex, determinism, species pick), 32/32 little-fire tests, `type-check:all`, bench 18.5 → 17.9 ms (the new trees are slightly cheaper), crags/woods/river screenshot review

### Slice 20 — Cloth panels (done)
- [x] `LowPoly.cloth(x0, x1, y, top, len, nx, ny, style, { emblem, rag, billow })`: double-sided grid, frayed hem (random cells dropped from the last two rows, every other bottom cell), an emblem band on rows 1–2, a slight belly, sway weight `(drop / len)^1.3` so the top edge stays pinned
- [x] `bannerMesh(col, emblem)` in the shared kit (pole + crossbar + 4×6 cloth, cached per colour, no LOD since thin cloth vanishes in a by-area LOD)
- [x] Little-fire: a banner in each wanderer's accent colour at the back-left of their fire, turned three-quarters to the camera and snapping with the day's wind. Tideglass: a pennant in the island's colour on the lantern roof that streams harder from calm to squall
- [x] Dropped: tent door flap (the tent mesh has no opening to hang it from) and the Powder Run start-gate banner (there is no gate mesh yet)
- [x] **Verification**: cloth test (hem frays, deterministic, top pinned, hem moves), 133 tests, `type-check:all`, benches unchanged (little-fire 17.9 ms, Tideglass 13.3 ms), screenshots of the pennant and banner (small at phone res)

### Slice 21 — Part rigs + shatter
- [x] `pixel/rig.ts`: a part kit (mesh per part with a pivot), `drawRig(fb, cam, kit, pose)` composing yaw/pitch/roll transforms parent to child (pelvis → torso → head/arms, pelvis → legs). Poses are pure functions: walk (stride, bob, counter-swing), lean, attack arc (wind-up, strike, recover with eased lerps), hit flinch, cast
- [x] Little-fire hero (3 classes) and night foes move to rigs built with the kit. The voxel look is kept by building parts from small voxel models
- [x] `shatter`: on death, each part becomes a debris piece (velocity from the hit impulse, spin, ground bounce, fade), pooled with a cap. Replaces the death burst particles where it reads better
- [x] **Verification**: pose unit tests (walk symmetry, attack returns to rest, child follows parent), debris cap + TTL, tri count, bench, combat screenshots
- Landed: `pixel/rig.ts` (`buildRig` splits a voxel model into parts by a classifier, so the voxel look stays; `partTransforms`/`drawRig`; `humanoidPose` walk + eased three-phase attack + flinch; `Debris` capped at 48, ~70–100 tick life). Hero has six parts (torso, legs, head, arms); brute/stalker/imp foes split by per-kind joint heights. Foes that vanish at night near the hero shatter away from them. Cast is the same arm arc. Bench little-fire 17.9 → 18.35 ms.

**Order:** 18 first, since 19–21 all build on it. 19 is the biggest visual win. 20 is small and can ride along with 19. 21 is the largest and riskiest, so do it last and only if the bench holds.

## Round 4 — feel, set dressing and sound (slices 22–26, from the third cinderwatch pass)

**What the third pass found:** the parts of cinderwatch not mined yet are the game layer: `61-monsters.js` (hits and deaths), `62-game.js` (crumble/rise build animation, slow motion), `32-props.js` (about 20 prop builders), `51-bestiary.js` (non-human rigs) and `80-audio.js` (layered ambience). `30-layout.js` (Catmull-Rom roads and streams), `70-pixelfont.js` and `72-ui.js` add nothing we lack.

**What we already have:** `pixel/sim-kit.ts` has shake and hitstop gated by Reduce Motion, but A Little Fire doesn't use them. `pixel/rig.ts` has `Debris` but one death style. `LowPoly` with `seg`/`deform`/`falloff`/`sway` can build every prop. Sound is one-shot synth `Tone`s only (`pixel/sound.ts`, `src/components/arcade/sound.ts`), with no looping beds.

### Slice 22 — Combat feel
- [x] `hitMonster`-style hit: white flash on the rig (`tint` pulse over ~6 ticks), flinch already in, knockback impulse scaled by attack kind and `1/sqrt(mass)` (brute heavy, imp light)
- [x] Wire `sim-kit` juice into A Little Fire: short hitstop on kills (2–4 ticks), shake on heavy hits and hero damage, slow motion on the last foe of a wave. All off under Reduce Motion / Calm
- [x] Death styles per foe kind, after `killMonster`: brute = rock (heavy, low spread, dust burst, stone chips), stalker = flesh (higher toss, dark ground splat decal), imp = ember (light spread, short life, glow embers). `Debris.shatter` gains `{spread, up, life}`
- [x] **Verification**: sim tests for knockback and hitstop counts, Reduce Motion zeroes shake/hitstop, bench
- Landed: `FOE_MASS` (brute 3.2, stalker 1, imp 0.55) scales knockback; kills push `sim.deaths` (drained by the renderer, capped at 16) and hold 2 ticks (brute 4 + shake); the night's last foe gives 40 ticks of half-speed. `Debris.shatter` takes a `ShatterStyle`. Hit flash was already in (`hitFlash` tint). Shatter now happens on every kill, not only at night. Bench 17.97 ms.

### Slice 23 — Build-in, crumble and loot
- [x] Shared `pixel/assemble.ts`: a mesh split into pieces (reuse `buildRig`'s classifier split) that rise into place with an eased drop (`easeOut`, staggered delays), each landing with dust and a small shake; the reverse crumble falls with spin
- [x] Use for A Little Fire's fire and camp upgrades and the wanderers' camps appearing. Basecamp buildings are a later candidate
- [x] Loot drops: kills spill a few coin/shard pieces through `Debris` with a bounce and a short magnet to the hero (pure, sim-side value; render-only pieces)
- [x] **Verification**: piece timing tests (all settle by the end time, none before their delay), screenshot mid-assembly, bench
- Landed: `pixel/assemble.ts` (`splitMesh` by angle sector × lower/upper band, `riseAt`/`crumbleAt`/`drawAssembly`), renderer-only. The fire pit assembles as a run starts, torches (now a LowPoly mesh instead of a box) drop together when placed and crumble when spent, and wood drops hop three times (`dropHop`) before the hover bob. The sim already magnets drops to the hero. No dust or shake on landing, to keep the sim untouched. Off under Calm. Bench 18.0 ms.

### Slice 24 — Prop kit
- [x] `pixel/props.ts` on `LowPoly`: grave, cart, bone pile and skull, cobweb (thin swaying strands between three points), fence and palisade runs, well, signpost, stone cairn stack, broken statue, grass tuft (3–5 swaying blades). Each one seeded, with a LOD
- [x] Biome set-dressing table in `little-fire/biomes.ts`: hollow = graves and webs, crags = cairns and statues, meadow = fences, carts and tufts. Placed by the existing scatter, cached per chunk
- [x] **Verification**: tri count per frame stays within the round 3 budget (+25%), unit tests for determinism and LOD, screenshots per biome, bench
- Landed: `pixel/props.ts` (10 kinds × 4 seeded variants, 12–108 tris, LOD on all but the smallest; `LowPoly.box` added), `ZONE_PROPS` + `propFor` in `biomes.ts`. The renderer seeds a 34-unit jittered grid once per world (about 190 props), keeps carts, wells, statues, fences and webs off paths, and keeps everything off water, the camp, NPC camps, trees and rocks. Drawn within 190 units, with grass and webs swaying. Render-only, so props don't block movement. Bench 18.0 → 18.35 ms.

### Slice 25 — Quadruped and hover rigs
- [x] `quadrupedPose`: four legs on diagonal phase pairs (front pair offset 2.6 rad from the back), body bob and pitch, tail counter-swing (`rigWolf`). `hoverPose`: bob and sway on a seeded clock, arms drifting (`rigWraith`/`rigWisp`)
- [x] Needs a design call first: rework the stalker as a wolf and the imp as a hovering wisp, or add new foes. Wayfinder's island foes could share the rigs
- [x] **Verification**: gait tests (diagonal legs in phase, opposite pairs opposed), screenshots, bench
- Landed: design call made in-session: the stalker is reworked as a four-legged shadow wolf (new 9×16×11 voxel model, seven parts: body, four legs, head, tail) on `quadrupedPose` (trot on diagonal pairs), and the imp floats on `hoverPose` (bobbing about 3 units up, legs trailing, sway). The brute keeps the humanoid walk. Wayfinder not touched. Bench 18.19 ms.

### Slice 26 — Ambient audio beds
- [x] Pure bed descriptor in `pixel/sound.ts`: layers (fire crackle = filtered noise + random pops, wind = brown noise with gust LFO, tension = low detuned drone) with target levels the game sets each tick (`fire`, `wind`, `tension`), damped like cinderwatch's `tgt`/`cur`
- [x] Desktop Web Audio player in `src/components/arcade/sound.ts` (looping noise buffers, gain ramps), mobile counterpart beside the existing mobile sound path. Mute and the Weather toggle apply
- [x] A Little Fire drives it: fire level from the hero's distance to the fire, wind from `treeWind`, tension at night and in waves. Tideglass gets wind and surf
- [x] **Verification**: descriptor tests (levels damp toward targets, mute zeroes), manual listen on desktop and mobile
- Landed: `pixel/ambience.ts` (`renderAmbienceLoop` makes seamless 6 s loops: noise crossfaded over the seam, LFOs in whole cycles; `AmbienceMix` damps toward targets and fades out twice as fast as it swells). `pcmWav` factored out of `renderWav`. Sims expose an `ambience` getter (Little Fire: fire by distance and fuel, wind by weather, tension at night and with foes near, river murmur; Tideglass: wind and surf by phase, tension in the squall). Desktop `src/components/arcade/ambience.ts` (looping buffers on the shared context, staggered starts) and mobile `updateArcadeAmbience` (looping expo-audio players, volume writes only on change). Silent while paused, hidden, backgrounded or after a run ends; mute applies. The Weather toggle doesn't gate ambience. Not yet listened to on a device or in the app (the arcade-play harness has no audio).

### Baked AO fix (after round 4)
- [x] **Stale bake:** the sim builds its world twice (constructor for the title, again at run start, same seed and different layout), and the bake was keyed on seed only. So AO, the tree-species cache and the slice 24 set dressing all described the title world. Before the fix, 0 of 118 trees had shade under them. Now `sim.worldVersion` is bumped in `buildWorld`, and the renderer rebakes and drops per-world caches on change.
- [x] **Too small to sample:** tree contact discs (r ≈ 6) were smaller than a 20-unit bake cell, so they usually missed every cell centre. The fix: canopy-sized discs (trees r = 16 + 8·scale, rocks 6 + 4·scale), a `corner` AO grid, per-tri AO from the mean of three corners, and `aoBilinear` for hero and foe tint. After the fix, 117 of 118 trees are shaded and the shade fades smoothly. Bench 18.06 ms.

**Order:** 22 first (cheap, the biggest feel win, builds on slice 21). 24 is the biggest visual win and is independent. 23 reuses 21's split. 25 waits on a design call. 26 touches two platforms, so it is a separate session.

## Explicitly not porting

- Tilt-shift DoF (phone readability), real shadow maps / SSAO (our baked shadows are the equivalent), GPU bump mapping (no tangents on CPU; baked speckle is the equivalent), VXGI / full probe volumes (slice 10's march + baked-AO sampling covers the dynamic case; statics are baked). Catmull-Rom road/stream layout (`30-layout.js`), pixel font and UI (`70`/`72`): our paths, river and HUD already cover them.

---

## Round 5 — lighting, atmosphere, water, pixel finish & scene life (slices 27–34)

Techniques remaining in `cinderwatch` (`10-gfx.js`, `20-post.js`, `29-biome.js`, `31-terrain.js`, `32-props.js`, `33-flora.js`, `40-fx.js`, `41-weather.js`, `90-main.js`), adapted to stay within the 60 fps iPhone Duo folded (`233×339`) and unfolded (`320×320`) mobile Hermes budget (`little-fire` ≤ 13.5 ms, `tideglass` / `wayfinder` ≤ 11.8 ms, `powder-run` ≤ 5.8 ms `--jitless`).

### Slice 27 — Hemisphere ambient + opposing fill light
- [x] Optional `groundR/G/B` + `fillDirX/Y/Z` + `fillR/G/B` on `LightRig`; `litAt` blends sky↔ground by `nz * 0.5 + 0.5`, adds opposing fill, and outputs point sum `pr/pg/pb` on `LitRGB`.
- [x] Wire into `little-fire` and `powder-run`; unit tests in `raster3d.test.ts`.

### Slice 28 — ACES filmic tone curve + 512-entry overbright LUT
- [x] `PostGrade.filmic`, `gradeCurvesHDR` (512 entries per channel for 0..2× overbright headroom, ACES curve + shadow-weighted toe lift); backwards-compatible with 256-entry `gradeCurves`.
- [x] `Framebuffer3D.grade`, `drawTri`, `drawMesh` preserve overbright range up to 511 when HDR LUT is installed.
- [x] Enable `filmic` across `little-fire`, `powder-run`, `tideglass`, and `wayfinder`; unit tests in `post.test.ts`.

### Slice 29 — Light-lit patchy mist + dual-radius bloom
- [x] `Framebuffer3D.mist` gains `windX/windY/patch/lightGain`; `evalMist` warms low mist from `litAt`'s point-light sum and adds drifting 2-wave patchiness.
- [x] `PostFx` adds a bounding-box-cropped 1/8-res wide bloom scatter blended with the tight 1/4-res core.
- [x] Wire into `little-fire` and `tideglass`; unit tests in `post.test.ts`.

### Slice 30 — Transient `LightFlashPool`
- [x] `shared/arcade/pixel/flashes.ts`: fixed-cap quadratic-decay flash pool (`cap = 4`) injecting transient point lights without evicting the primary fire/rider light.
- [x] Wire into `little-fire` (deaths, magic impacts, fire light/feed) and `powder-run` (gems/notes/tricks); unit tests in `flashes.test.ts`.

### Slice 31 — Water ripple normals + grazing sky Fresnel + wet banks/puddles
- [x] `little-fire/ground.ts`: deterministic `puddles` mask on dirt roads + darkened damp riverbanks.
- [x] Animated 2-wave ripple normals + grazing sky Fresnel on `little-fire` river, shimmering Fresnel on `tideglass` & `wayfinder` seas, glistening rain puddles on `little-fire` roads; unit tests in `ground.test.ts`.

### Slice 32 — Fire-lit weather + atmospheric dust & fireflies
- [x] `WeatherFx`: add `"dust"` and twinkling `"firefly"` types plus `draw(fb, ambient, lights)` lighting drops near projected fires/lamps.
- [x] Wire into `little-fire`, `powder-run`, `tideglass`, and `wayfinder`; unit tests in `weather.test.ts`.

### Slice 33 — Ordered Bayer dithering + luma-weighted shadow grain
- [x] `Framebuffer3D.dither` (4×4 Bayer in `clearSky`), Bayer dither folded into `PostFx.vignette`, and shadow-weighted luma grain in `PostFx.grain`; enable across all four 3D games; unit tests in `post.test.ts`.

### Slice 34 — Combat FX, biome flora/strata & damped camera
- [x] **34a:** `Framebuffer3D.drawRibbon`, jagged magic lightning trails, melee cleave ribbons, fire-lit smoke, and Z-buffered terrain-conforming kill splats in `little-fire`.
- [x] **34b:** `shroom`, `reeds`, `basalt`, `log` props in `props.ts`; `charred` ember-tip trees in `flora.ts` (for Crags birches); riverbank reeds, glowing mushrooms & slope rock strata in `little-fire`.
- [x] **34c:** Double-damped follow camera with movement/combat look-ahead and subtle zoom in `little-fire` (Respects Reduce Motion).

### Slice 35 — Audio realism (desktop & mobile)
- [x] Pure `pitchJitterFor(event)` helper in `pixel/sound.ts` (±5% pitch scatter on tactile/repeated SFX; melodic fanfares unchanged).
- [x] Desktop `src/components/arcade/sound.ts`: apply `pitchJitterFor`, optional `{ pan, gain, pitch }`, and subtle `ConvolverNode` room reverb for tactile effects.
- [x] Mobile `mobile/src/games/pixel/arcade-audio.ts`: apply `pitchJitterFor` via `setPlaybackRate` (guarded).
- [x] Unit tests in `mobile/src/games/pixel/sound.test.ts`.

### Object Disappearance & Clipping Pass
- [x] Lower `LOD_PX` (`14 → 11`) in `pixel/raster3d.ts` and drop `lod` on hero/camp props (`buildFirePitMesh`, `buildTentMesh`, `flowers`, `stump`, `sapling`, `crystalCluster`, `buildTorchMesh`) so stones/poles/petals never pop out mid-range.
- [x] Elevate fire-pit stones & anchor `pitBaseZ` cleanly on slopes; Z-buffer-occlude `drawFireGlow` slices behind foreground hero/props.
- [x] Move `drawBlobShadows` before `applyPost` / `blitFB` in `little-fire/render.ts`.
- [x] Pad `sphereHidden` in `drawMesh` by sway amplitude (+ early sway backface culling), terrain cells by `zMid` + `CELL * 1.4`, fences by segment length, and decouple tent distance check from fire.
- [x] Fix Tideglass ocean upward `+Z` triangle winding (`tideglass/render.ts`).
- [x] Regression tests for `buildFirePitMesh` LOD & Tideglass sea rendering.

### Measured `--jitless` benchmarks (after Round 5 + Clipping Pass, 240 frames)

| Game | Folded (`233×339`) | Unfolded (`320×320`) | Painter calls/frame |
|---|---|---|---|
| `little-fire` | 13.77 ms avg (p95 14.92) | 14.14 ms avg (p95 14.59) | 70 |
| `tideglass` | 10.65 ms avg (p95 10.92) | 12.21 ms avg (p95 14.37) | 45 |
| `wayfinder` | 10.64 ms avg (p95 15.41) | 11.55 ms avg (p95 17.02) | 53 |
| `powder-run` | 5.68 ms avg (p95 6.16) | 5.76 ms avg (p95 6.30) | 64 |

---

## Round 6 — interactive ground fog, reactive vegetation & displacement trails (slices 36–39)

### Slice 36 — Shared `WakeField` + Interactive Ground Fog
- [x] `shared/arcade/pixel/wake.ts`: fixed-cap `WakeField` ring buffer (`cap = 20`) for movers, melee swings & magic bolts plus `GroundFog` Z-buffered swirling ground-fog wisps (0 painter calls).
- [x] `Framebuffer3D.mist.clearings` + `evalMist` dome suppression and displaced outer rim thickening.
- [x] Wire into `little-fire` (fires, hero, foes, melee/magic wakes) and `tideglass` (Wick, NPCs, coastal/squall ground fog); unit tests in `wake.test.ts`.

### Slice 37 — Reactive Vegetation Bending
- [x] `Framebuffer3D.swayZ` in `pixel/raster3d.ts` (underfoot flatten clamped above root ground height); extend `drawMesh` `sphereHidden` sway padding.
- [x] Hook `WakeField.bendAt` (radial parting, underfoot flatten, spring recoil) into `little-fire` (`tuft`, `reeds`, `web`, `flowers`, `sapling`) and `tideglass` (`tuft` dune grass); unit test in `raster3d.test.ts`.

### Slice 38 — 3D Displacement Snow Trails (`powder-run`)
- [x] `SnowCarveTrail` in `shared/arcade/pixel/trails.ts`: sculpted icy groove floor (`surfaceZ + 0.55`), left/right 3D raised snow berms (`LightRig` N·L lit + specular), landing impact craters, and edge carve spray.
- [x] Wire into `powder-run/render.ts`; unit tests in `trails.test.ts`.

### Slice 39 — Ground-Conforming Footprints (`tideglass` & `little-fire`)
- [x] `FootprintTrail` in `shared/arcade/pixel/trails.ts`: alternating left/right stride aligned to movement direction on `snow`, `sand`, `mud`, and `ash` with stippled fade-out.
- [x] Wire into `tideglass` (`PEAK` snow & `SHORE` wet sand for Wick and patrolling NPCs) and `little-fire` (snow peaks, wet rain mud, Crags ash); unit tests in `trails.test.ts`.

### Measured `--jitless` benchmarks (after Round 6 + daytime exposure & world-firefly pass, 240 frames)

| Game | Folded (`233×339`) | Unfolded (`320×320`) | Painter calls/frame |
|---|---|---|---|
| `little-fire` | 12.77 ms avg (p95 13.25) | 13.74 ms avg (p95 14.46) | 70 |
| `tideglass` | 10.61 ms avg (p95 10.96) | 12.49 ms avg (p95 15.23) | 45 |
| `powder-run` | 5.87 ms avg (p95 6.40) | 6.05 ms avg (p95 6.94) | 64 |
