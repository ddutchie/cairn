# Native Metal arcade renderer in Cairn mobile

Status: in progress (December 2026) on `feat/native-metal`. All 5 3D arcade games (Little Fire, Powder Run, Tideglass, Astro Miner, Wayfinder) run on Metal in Cairn mobile; per-game parity sheets and retiring WebView on iOS are next. Prototype: `mobile/prototypes/edr/`.

## Why

The iOS app runs the 3D arcade games (`little-fire`, `powder-run`, `tideglass`, `astro-miner`,
`wayfinder`) in a WKWebView with the WebGL2 renderer (`WebViewArcadeView.tsx`,
`gpu-arcade-assets.ts`). The prototype renders the same simulation with Metal: hardware ray-traced
GI, reflections and shadows, EDR output, and quality tiers, at 3.3 / 5.6 / 6.5 ms GPU p95
(low / balanced / high) on the Duo. The game logic stays shared TypeScript; only the renderer moves.

## Parity, as of the December pass (Night 8 and day, WebGL vs native)

Matches: layout, HUD, fog volume and clearings, flame burn, projectile corridors, wake marks,
shadows (day and night), bloom, fire light falloff.

A first pass listed five gaps (resolution, grade, framing, text, sky tint). All five came from
the harness running at 320×226 ×3 while the phone ran at 475×334 ×2. Native already sizes the game
with the WebView's formula (`WebViewArcadeView.tsx`: k = min(round(h / 320), floor(w / 160))). At
the same size (`?w=475&h=334&k=2&fixture=night8&phase=day`), framing and HUD text match exactly. Mean
sRGB over four regions (whole frame, river, left grass, ground near the fire) is within 7/255 per
channel. The one exception is the ground's blue channel (+13 on native), where native had spell
particles in frame and WebGL didn't. No renderer change was needed.

To compare in future, run the harness at the device's game size. Measure regions, don't judge by
eye.

## Architecture

```
React Native screen (ArcadeGame / WorkspaceGame)
  └── <NativeArcadeView game=… save=… fx=… />     Expo module, new: mobile/modules/native-arcade
        ├── MTKView + NativeGameView renderer     from prototypes/edr (Swift)
        ├── NativeRayScene, NativeGPUTimers
        └── JavaScriptCore context                runs the shared game bundle (NativeGame.js)
              └── frame results → Float32Arrays → Metal uniforms
```

- The simulation already runs headless in JavaScriptCore in the prototype
  (`NativeSimulation.js`). The module owns that context; the RN JS thread is not on the frame path.
- Events that the WebView posts today (sound cues, acoustics, ambience, results, saves, haptics)
  go out as Expo module events with the same payloads, so `WebViewArcadeView.tsx`'s handlers
  move over largely unchanged.
- Input: the module's view takes touches natively and forwards them to the sim in JSC, which
  avoids the RN bridge latency.

## Steps

1. **Extract.** *(Done)* Move the renderer out of `prototypes/edr` into `mobile/modules/native-arcade`
   (Expo module, iOS only). Keep the prototype app building against the module for the
   flags and benchmarks.
2. **Bundle.** *(Done)* Build the shared game bundle for JSC as part of the mobile build (`mobile/scripts/gen-native-arcade.js`),
   with `--check` and `--if-available` like `gen-gpu-arcade.js`.
3. **Bridge.** *(Done)* Define a typed event and command contract (`shared/arcade/bridge.ts` — `ArcadeBootPayload`,
   `HostToGameMsg`, `GameToHostMsg`, `createGameOutbox`) shared by the WebView and native paths, wired through
   `NativeArcadeModule.swift` and `WebViewArcadeView.tsx`.
4. **Parity.** *(Little Fire done; 4 games left)* Repeat the side-by-side for each game, using the harness fixtures (`?fixture=night8&phase=day|night`)
   and the native `--capture` flags for side-by-side sheets per game.
5. **Games.** *(All 5 done)* Little Fire, Powder Run, Tideglass, Astro Miner and Wayfinder are all wired on Metal
   (including custom 2D sky/space backdrops, static mountain caching, portrait blits, Wayfinder's 2D ocean surface +
   3D island mode, live Crisp/TAA/Upscale, Metal perf overlay, and multi-mode touch input).
6. **Switch.** *(Done)* Add a Renderer switch (Metal / WebGL) in the arcade toolbar menu (`arcade_renderer` in meta),
   defaulting to Metal on Metal-capable iOS devices (hardware RT gets full tiers; non-RT runs at the low tier;
   WebGL stays as fallback until Metal has shipped one release).
7. **Quality & thermals.** *(Done)* Map `fx.quality` to the native tiers (`low` / `balanced` / `high`) plus live
   Crisp (`1×` / `2×` / `4×`), TAA, Temporal upscale, 60 FPS cap, Metal pass switcher, and `NativePerfOverlay`.
   Thermal adaptation steps 120 → 60 Hz first at `.fair` before lowering quality at `.serious`/`.critical`.
   Post-process & GI buffers cap at 1× game resolution, GI trace+temporal and fog march+temporal are fused,
   à-trous GI filtering uses 3×3 taps, High-tier RT shadows skip both shadow-map passes, and RT point shadows
   cap at the top 4 lights.
8. **Retire.** *(Pending — next release)* Once Metal is stable across all five games for one release, drop the WebView path on iOS. Android keeps WebGL.
9. **2D games & Arcade Menu.** *(Optional follow-up)* `ArcadeMenu`, `task-force`, `inbox-zero` and `office`
   already run natively on React Native Skia (`PixelGameView`). Because Wayfinder now ships `surface2d.js` +
   the `is2DOnly` nearest-neighbor Metal fast path, migrating them onto `NativeArcade` is low-risk if we later
   want off-RN-thread 2D rendering or to drop Skia from the arcade.

## Risks

- **App size.** The module adds the Swift renderer and a second copy of the game bundle.
  Measure this.
- **JSC performance.** There is no JIT restriction for in-app JSC, but run the profile on older
  devices.
- **Thermals.** The high tier runs the Duo into thermal state 2. Adaptive stepping needs to be on
  by default.
- **Test coverage.** The parity checks are screenshots. Add a capture mode to CI on a simulator
  for the non-RT tier.
