# A Little Fire — Standalone macOS, Apple TV & iPhone Prototype

Standalone native Metal host for **A Little Fire** with full hardware game-controller support (`GCController`), procedural non-workspace worlds, live in-game Graphics Settings, and native `AVAudioEngine` procedural audio.

It reuses the exact same TypeScript simulation (`shared/arcade/little-fire/`), procedural synth (`shared/arcade/pixel/synth.ts` & `ambience.ts`), and Metal + Ray Tracing + MetalFX renderer (`mobile/modules/native-arcade/ios/`).

---

## 1. Run & Test on macOS (Fastest Loop)

Requires macOS 14+ with Xcode Command Line Tools installed. No Xcode project needed.

```bash
node scripts/run-little-fire-tv.js
```

What this does:
1. Rebuilds `mobile/modules/native-arcade/ios/NativeGame.js` from the latest `shared/arcade/` sources.
2. Compiles the standalone macOS Metal executable into `/tmp/cairn-little-fire-tv-prototype` (cached; only recompiles when Swift files change).
3. Launches a 1280×720 window (press **⌘F** or use the app menu for Full Screen).

Useful flags:
- `node scripts/run-little-fire-tv.js --build-only` — compile without launching.
- `node scripts/run-little-fire-tv.js --app` — build and open the signed app in `~/Applications` instead. Only this one can play with friends, since Game Center needs a signed app.
- `node scripts/run-little-fire-tv.js --app -- --felag` — the autopilot finds a group and plays, printing how it goes on `FELAG` lines. The Apple TV app takes `--felag` too. Each device needs its own Game Center account, and a display that is off stops the game.
- `node scripts/run-little-fire-tv.js -- --couch` — two autopilots play together on one screen, printing how it goes. `--shots 8 --shots-to DIR` saves a picture of each player's view every 8 seconds. The Apple TV app takes `--couch` too.
- `node scripts/run-little-fire-tv.js --force` — force Swift recompilation.

Two players on one screen: with two controllers connected, press **A** on the second while the title shows. With one controller, press **⌘2** on the title and the second player gets the keyboard.

Saves, best score, and graphics settings persist in:
`~/Library/Application Support/ALittleFirePrototype/save.json`
(You can reset your saved run anytime from the macOS menu bar: **Clear Saved Run**.)

---

## 2. Build & Deploy to Apple TV (tvOS)

Requires Xcode with the tvOS SDK installed, an Apple Developer account (free or paid), and an Apple TV on the same local network.

### One-time Apple TV pairing
1. On your **Apple TV**: open **Settings → Remotes and Devices → Remote App and Devices** and leave that screen open.
2. On your **Mac**: open **Xcode → Window → Devices and Simulators → Devices** (`⇧⌘2`).
3. Select your Apple TV in the list and enter the 6-digit PIN displayed on the TV.

### Build & Run
1. If you edited any TypeScript game files, refresh the JS bundle first:
   ```bash
   node mobile/scripts/gen-native-arcade.js
   ```
2. Open the Xcode project:
   ```bash
   open prototypes/little-fire-tv/ALittleFireTV.xcodeproj
   ```
3. Select the **ALittleFireTV** target → **Signing & Capabilities**:
   - Check **Automatically manage signing**.
   - Choose your **Team** (and customize the Bundle Identifier if needed, e.g. `com.<yourname>.alittlefire.tv`).
4. Pick your paired **Apple TV** in the Xcode run destination dropdown and press **⌘R**.

The game script runs in Hermes, from the copy CocoaPods fetched for the Cairn app: run `npx pod-install` in
`mobile/` once if `mobile/ios/Pods/hermes-engine` is missing. The build compiles the script to bytecode.
Launch with `--engine jsc` to run it in JavaScriptCore instead.

### Verify tvOS compilation from the terminal (without signing)
```bash
xcodebuild -project prototypes/little-fire-tv/ALittleFireTV.xcodeproj -scheme ALittleFireTV \
  -destination generic/platform=tvOS -derivedDataPath /tmp/alittlefire-tv-dd CODE_SIGNING_ALLOWED=NO build
```

### iPhone and iPad
```bash
node scripts/run-little-fire-tv.js --phone=<device>   # name or id from `xcrun devicectl list devices`
```
Builds the signed app, installs it and opens it. `--phone` on its own only builds. If the connection
test app (`prototypes/little-fire-link/`) is on the phone, delete it first: it has the same identifier, and iOS would
reopen its SwiftUI window in the game, which stays black and then crashes. Add `-- --felag` to have the
autopilot find a group and play. It runs in Hermes, as on Apple TV, at up to 60 frames a second.

To play it on a device that is not at hand, upload the iPhone, Apple TV and Mac apps to TestFlight, for internal testers only:
```bash
node scripts/run-little-fire-tv.js --testflight        # or one of them: --testflight=phone, =tv, =mac
```
Xcode must be signed in to the team's Apple account. Otherwise set `ASC_KEY_ID` and `ASC_ISSUER_ID` for a key in
`~/.appstoreconnect/private_keys/`; that way signs with this Mac's Apple Distribution certificate and the profiles
"A Little Fire App Store", "A Little Fire TV App Store" and "A Little Fire Mac App Store". The Mac app can host meanwhile, even with its screen locked: `--app -- --felag`.

In the simulator there is no ray tracing. `make-project.rb <folder>` writes the project to build it from,
with the scheme `ALittleFirePhone`.

---

## 3. Controls & Auto-Switching Prompts

Any MFi, Xbox, PlayStation, or Switch Pro controller works out of the box on **macOS**, **Apple TV**, and **Cairn Desktop** (Windows/macOS/Linux via the Gamepad API).

HUD prompts automatically switch between controller badges and keyboard keys based on your most recent input.

| Action | Controller | Keyboard |
|---|---|---|
| Move (360° analog) | **Left Stick** | `WASD` / Arrow keys |
| Menu / Sheet navigation | **D-Pad** or **Left Stick** | Arrow keys / `WASD` |
| Attack / Confirm / Continue | **A** (Cross) or **RT** | `Space` / `Enter` |
| Interact / Feed Fire / Trade / New Run | **X** (Square) | `E` / `F` |
| Back / Close / Cancel | **B** (Circle) | `Esc` |
| Hero / Gear / Camp Sheet | **Y** (Triangle) | `C` |
| Cycle Sheet Tabs | **LB** / **RB** | `Tab` |
| Forest / Cave Map | **Menu** (Start) | `M` |
| Graphics Settings | **Options** (View / Share) *(or **Menu** on Title)* | `G` |
| Valhalla Toggle (Title) | **LT** | `V` |

### Apple TV Siri Remote (`GCMicroGamepad`)
If no Xbox/PlayStation/MFi controller is connected on Apple TV, the Siri Remote works automatically (and yields immediately if a full controller connects):

| Action | Siri Remote |
|---|---|
| Move (360° analog) / Menu nav | **Touch surface / Clickpad ring** |
| Context Play Action (Feed fire, Trade, Cave, Drain, Break, Pry, Confirm) | **Clickpad Center** (`OK`) |
| Pause & Unified Menu (`HERO · WORLD · SETTINGS`) | **Play / Pause** |
| Back / Close | **Back (`<`)** |

---

## 4. Live in-game settings

Press **Options** (controller) or **`G`** (keyboard) on the Title screen or during a run to open **Settings**. Apple TV selects quality and resolution automatically.

- **Quality:** `LOW` (direct + shadows + bloom) / `BALANCED` (+ GTAO/RTGI + SSR) / `HIGH` (+ 2-ray RTGI + RT shadows + dense grass)
- **Resolution:** `PIXEL` / `TAAU 67%` / `NATIVE` / `SUPER 1.5X` / `SUPER 2X` *(steps above native adapt to the display's scale on Desktop, Mobile, and Web/Steam Deck; the macOS prototype falls back to `NATIVE` = 2×)*
- **Temporal AA (TAA):** `ON` / `OFF` *(turning TAA off while on `TAAU 67%` drops cleanly back to `NATIVE`)*
- **Bloom / Vignette / Film Grain / Weather FX / Perf HUD**
- **Vibration** is on by default and independent of sound. Supported Apple TV and native Mac gamepads use Core Haptics. The Siri Remote keeps visual and audio cues. In the mobile game, use **Visual effects → Vibration** for device haptics.

The shared cue selector in `shared/arcade/little-fire/feedback.ts` chooses one pattern per frame. Hero damage gives one firm pulse, hearth damage gives two lighter taps, nearby Titan slams give a low rumble and gathering gives a small tick. High priority warnings can interrupt ordinary contact feedback.

All changes apply live to both Metal and JS and are saved automatically.

---

## 5. Architecture Notes

- **Procedural worlds (`standalone: true`):** Every new run calls `generateStandaloneWorld()` (`shared/arcade/little-fire/standalone-world.ts`) to seed 4–6 game-specific Little Fire regions and omens. Continuing a saved run restores its saved world (`save.projects`) instead of re-seeding.
- **Audio (`SoundEngine.swift`):** Uses `AVAudioEngine` with a 12-voice SFX pool + looping stereo ambience beds. Each sound is rendered once from Cairn's shared JS synth (`renderSfx` / `renderAmbience`) and cached as an `AVAudioPCMBuffer`.
- **tvOS Home-button protection:** `LittleFireTVViewController` subclasses `GCEventViewController` with `controllerUserInteractionEnabled = false` so pressing **B / Menu** stays inside menus instead of exiting to the Apple TV Home Screen.

## Capture voxel review sheets

From the repository root with Node 22.2 or newer, run `node scripts/little-fire-sheets.mjs`.
Open `tmp/little-fire-sheets/` for labeled front and back PNGs of heroes, NPCs, surface foes
and cave foes. The additional `props.png` uses the software renderer for two fixed views of the static camp meshes, without cloth motion or flame effects.
`forest.png` shows the stump, pillar, cave entrance and both runestone states.
`deaths.png` samples the seeded model viewer at six ticks after defeat. The camera follows the expected travel and widens with time. Selecting specific foes also generates this sheet.
For a fixed lighting comparison, run `node scripts/little-fire-sheets.mjs tmp/little-fire-sheets --lighting`. The four panels of `lighting.png` show day, dusk, night and the cave entrance in reading order. These are software 3D frames before interface overlays. Check Metal bloom, shadows and fog on the TV.
For a continuous Warden playthrough on standalone seed 1, run `node scripts/little-fire-sheets.mjs tmp/little-fire-sheets --campaign`. Each `act-1.png` through `act-4.png` has one day per row, with daylight, dusk and battle from left to right. The software renderer samples the run without the HUD or screen overlays, warming up for 90 ticks before each frame. Use the TV for weather particles, UI legibility and performance.
`trees.png` compares the five tree species and `ground.png` shows saplings, rocks and flowers. The default output directory is ignored by Git. Rerunning replaces those files.

For a comparison, save the same lineup in two directories before and after editing the models.

```sh
node scripts/little-fire-sheets.mjs /tmp/before imp thief brute titan stalker shaman
node scripts/little-fire-sheets.mjs /tmp/after imp thief brute titan stalker shaman
```

With a lineup only `foes.png` is written, in the requested order. Each voxel occupies six pixels.
Both views preserve the same X axis so you can compare details vertically. These are static
voxel projections. Check scale, motion, lighting, held items and low-poly props in the game.

### Controller HUD review

Run `node scripts/little-fire-sheets.mjs tmp/little-fire-sheets --hud` for `hud.png`. This uses the software renderer with the TV's 640 × 360 logical layout, overscan insets and locked quality settings. The staged scenes show a night 6 hearth hit, night 9 with no wood in calm mode, twin attacks in a blizzard and the vibration setting. The left column uses the remote and the right uses a gamepad. Check actual contrast, input, haptics and frame pacing on hardware.

### Idle demo

Leave the class cards focused for 20 seconds. Every 24 seconds the game switches to another live seeded scene. Only unlocked heroes appear. The first button, stick gesture or tap returns to the existing selection. Settings, new-run confirmation and save previews suppress the demo. The title retains audio, save and feedback ownership.

Run `node scripts/little-fire-sheets.mjs tmp/little-fire-sheets --attract` to sample each scene nine seconds in. The four panels in `attract.png` use the software renderer and the locked starting roster. Check fades, Menu, stick release and the first live frame on Metal separately.

## 6. Performance bench harness

```bash
npm run arcade:bench-tv -- --list
npm run arcade:bench-tv -- --tiers a19 --scenario night8 --duration 60
npm run arcade:bench-tv -- --tiers a19,a15,a12 --ablate
```

`scripts/bench-little-fire-tv.mjs` drives the macOS prototype (`scripts/run-little-fire-tv.js --build-only` first) one config per run with `--perf-log --gpu-timers`, time-boxes each run (default 60 s, first 15 s warmup) and writes `tmp/little-fire-tv-bench/<timestamp>/summary.md` with fps, GPU/JS p95 and per-pass GPU ms. `--scenario cave` runs the camp→cavern bench instead of night 8; `--full` waits for the BENCH summary (`--bench-exit`); `--no-build` skips the rebuild.

Bench on the Mac, not the Apple TV simulator: the simulator runs Metal on the host GPU with no ray tracing (`Ray tracing: off (supported false)`), so its GPU times don't predict any Apple TV. The `--tier a12|a15|a19` flags reproduce each box's resolution/quality path on the Mac. Use the simulator only to verify boot and bench flow (`xcrun simctl launch --console … --bench-night 8 --perf-log --gpu-timers`); use a physical Apple TV for absolute numbers.

### Physical Apple TV 4K stress test & Instruments trace

Find the Apple TV's UDID with `xcrun devicectl list devices`, then build, install, and run `--bench-night 8` (note the `--` separator before app arguments):

```bash
UDID=<APPLE_TV_UDID>
xcodebuild -project prototypes/little-fire-tv/ALittleFireTV.xcodeproj \
  -scheme ALittleFireTV -configuration Release \
  -destination "id=$UDID" -derivedDataPath /tmp/alittlefire-tv-dd build

xcrun devicectl device install app --device "$UDID" \
  /tmp/alittlefire-tv-dd/Build/Products/Release-appletvos/ALittleFireTV.app

# Night 8 stress bench (prints fps, missed refreshes, GPU/JS p50/p95/p99, per-pass GPU ms, thermal)
xcrun devicectl device process launch --device "$UDID" --console --terminate-existing \
  com.cairn.alittlefire -- --bench-night 8 --bench-exit
```

Useful A/B flags after `--`: `--quality low|balanced|high`, `--taau-pct 50|67`, `--gi-full`, `--bench-cave`.

To check whether the A19 GPU is staying at its lowest clock state (`Minimum`) with `Nominal` thermal headroom (rather than clocking up to hold 60 fps), record an Instruments **Game Performance** trace during the same bench:

```bash
rm -rf /tmp/tv-perf.trace
xcrun xctrace record --device "$UDID" --template 'Game Performance' \
  --time-limit 45s --output /tmp/tv-perf.trace \
  --launch -- com.cairn.alittlefire --bench-night 8 --bench-exit

# Export GPU P-states, thermal state, and app CPU %
xcrun xctrace export --input /tmp/tv-perf.trace \
  --xpath '/trace-toc/run[@number="1"]/data/table[@schema="gpu-performance-state-intervals"]' \
  --output /tmp/tv-pstate.xml
xcrun xctrace export --input /tmp/tv-perf.trace \
  --xpath '/trace-toc/run[@number="1"]/data/table[@schema="device-thermal-state-intervals"]' \
  --output /tmp/tv-thermal.xml
xcrun xctrace export --input /tmp/tv-perf.trace \
  --xpath '/trace-toc/run[@number="1"]/data/table[@schema="ProcessCPUUsage"]' \
  --output /tmp/tv-cpu.xml
```

### Steam Deck stress test (`--bench=modes`)

Build the Linux AppImage, deploy it atomically over SSH (so an open game doesn't hit `ETXTBSY`), and sweep all five resolution presets (`PIXEL`, `TAAU 67%`, `NATIVE`, `SUPER 1.5X`, `SUPER 2X`) on Gaming Mode's Xwayland display:

```bash
npm run arcade:build-steamdeck
scp dist-steamdeck/A-Little-Fire-x86_64.AppImage deck@steamdeck.local:~/Games/A-Little-Fire-x86_64.AppImage.tmp
ssh deck@steamdeck.local 'chmod +x ~/Games/A-Little-Fire-x86_64.AppImage.tmp && mv -f ~/Games/A-Little-Fire-x86_64.AppImage.tmp ~/Games/A-Little-Fire-x86_64.AppImage && DISPLAY=:1 ~/Games/A-Little-Fire-x86_64.AppImage --bench=modes'
```

Other `--bench=` targets: `night`, `cave`, `night-quick`, `cave-quick`, `shot`. Automated `--bench` runs never overwrite saved game progress or saved FX settings.
