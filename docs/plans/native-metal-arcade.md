# Native Metal arcade renderer in Cairn mobile

Status: planned (December 2026). Prototype: `mobile/prototypes/edr/` on `feat/native-metal`.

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

1. **Extract.** Move the renderer out of `prototypes/edr` into `mobile/modules/native-arcade`
   (Expo module, iOS only). Keep the prototype app building against the module for the
   flags and benchmarks.
2. **Bundle.** Build the shared game bundle for JSC as part of the mobile build (the step
   `make-project.rb` does now), with a hash check like `gpu-arcade-assets.ts`.
3. **Bridge.** Define a typed event and command contract (start, pause, resume, setFx, load save
   in; cue, echo, ambience, results, save out) in `shared/arcade/` so the WebView and native
   paths share it.
4. **Parity.** Repeat the side-by-side for each game, using the harness fixtures (`?fixture=night8&phase=day|night`)
   and the native `--capture` flags for side-by-side sheets per game.
5. **Games.** Little Fire first, then the others. Each game needs its draw lists covered by the
   native pipelines; powder-run and tideglass have water and spot paths the prototype only
   partly exercises.
6. **Switch.** Add a setting (Settings → Arcade → Renderer: Metal / WebGL), default Metal on
   devices with Apple GPU family 9 or later (hardware RT). Others get Metal at the low tier;
   WebGL stays as the fallback until Metal has shipped one release.
7. **Quality.** Map the existing Quality setting to the native tiers, with adaptive thermal
   stepping on by default.
8. **Retire.** Once Metal is stable, drop the WebView path on iOS. Android keeps WebGL.

## Risks

- **App size.** The module adds the Swift renderer and a second copy of the game bundle.
  Measure this.
- **JSC performance.** There is no JIT restriction for in-app JSC, but run the profile on older
  devices.
- **Thermals.** The high tier runs the Duo into thermal state 2. Adaptive stepping needs to be on
  by default.
- **Test coverage.** The parity checks are screenshots. Add a capture mode to CI on a simulator
  for the non-RT tier.
