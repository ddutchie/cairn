# A Little Fire — Nordic Music & Soundscape Guide

Companion to [`docs/audio-mastering.md`](audio-mastering.md). Documents the procedural Nordic soundtrack, expanded stereo soundscapes, native `AVAudioEngine` routing, and the interactive **Nordic Audio Studio** debug page.

## Architecture Overview

Music and ambient beds remain procedural. Desktop, iOS, macOS and Apple TV share the same synthesis, sampled effects and loudness mastering.

### Audio style

Open settings with G and cycle **Audio style**. The choice is saved per device and applies to the next effect. Original uses the procedural sounds, Recorded uses the recording where available, and Hybrid (default) layers both. Unmapped sounds stay procedural in every mode.

The first 20 mapped cues cover grass, snow, wood, stone and dirt steps, six armour sets, doors, logs, wood and stone impacts, chopping, falling trees and three enemy hit textures. Another 26 cover all 11 enemy movements, eight death cues, six village work sounds and bridge creaks. Multi-hit sequences render into one voice. Attack warnings stay procedural. In Audio Studio, use **World auditions → Audio style** with Enemy approach or the village scene to compare the same sequence.

The foley recordings come from Kenney’s [Impact Sounds](https://kenney.nl/assets/impact-sounds) and [RPG Audio](https://kenney.nl/assets/rpg-audio), both CC0. Concrete stands in for stone and generic footsteps for dirt.

Five environmental cues use short excerpts of [Park ambiences by Thimras](https://opengameart.org/content/park-ambiences) and [Fireplace Sound loop by PagDev](https://opengameart.org/content/fireplace-sound-loop), both CC0. The park recordings were made in Adelaide, Australia. The bird clips are brief calls without a species designation. The existing game scheduler positions chirps, trills, gusts, ripples and ember pops. Each has three distinct takes. Use **World auditions → Field recordings** to compare them without changing the weather in game.

Roof rain and thunder use separate frequency bands and excerpts of [rain and thunders by kindland](https://opengameart.org/content/rain-and-thunders) (CC0). The roof cue stays local to cottages. The thunder cue retains the distance-dependent delay after lightning. Use **Village · Summer Storm** in World auditions to compare styles with the rain, wind, fire and river beds enabled.

Twelve additional effects cover cave drips, rock movement, the sluice, wading, wet boots, ice and falling snow. The nearest wet cell within four tiles anchors the ambient drip. A drained cell is silent. Snow and blizzards replace river ripples with ice cracks near the bank. The ice cue follows the weather, even on stretches where the water is still passable.

In World auditions, try **Gloomstone Cave**, **Underground Water** and **Long Winter**. Scene default selects stone underground, snow in winter and grass elsewhere. Choose a different surface to override it.

The additional CC0 sources below go in the same `field` directory. The cavern and snow sounds are designed layers. The cavern uses filtered ambience with Kenney impacts, and falling snow uses staggered dry crunches.

| Source | Local file |
|---|---|
| [Dark Cavern Ambient by Paul Wortmann](https://opengameart.org/content/dark-cavern-ambient) | `dark_cavern_ambient_002.ogg` |
| [Water Drops by CeoxBlackj](https://opengameart.org/content/water-drops) | `water drops.mp3` |
| [Object Dropping into Water by angeloyazar](https://opengameart.org/content/object-dropping-into-water-0) | `water_drops_1.ogg` |
| [Ice cracking by timbreknight](https://freesound.org/people/timbreknight/sounds/342546/) | [Ogg preview](https://cdn.freesound.org/previews/342/342546_3562222-lq.ogg) saved as `ice.ogg` |
| [4 dry snow steps by Iwan “qubodup” Gabovitch](https://opengameart.org/content/4-dry-snow-steps) | [MP3 preview](https://opengameart.org/sites/default/files/ssd.mp3) saved as `ssd.mp3` |

The World Tree's 29 cues (`shared/arcade/little-fire/realm-sounds.ts`) cover each arch, the way out, the root breaking ground, the lantern, what each realm lets you use, and a blow for each material that lands (`blow-*`). All but the runestone's chime layer recordings other cues already use, so they need no sources of their own. Another 19 cues of the valley and caves are mixed the same way: gates, traps, chests, pots, gusts, feeding the fire and the titan's slam. Attack warnings, birds, penguins, spells and weapon swings stay procedural.

### Hero and creature voices

World auditions → Hero reactions plays a six-second sequence with the selected hero and enemy. The encounter is compressed for comparison. During play the hero waits 54 ticks after a distant call to react. Warnings cancel a pending response. A response has a 15-second cooldown and pain has a separate 100-tick cooldown. Pain follows a surviving hit and leaves the existing damage alert intact. Breath, effort and reactions share a pause to prevent overlapping lines. Enemy approach plays each creature’s call, movement and combat sequence.

The Ranger takes a quick breath, the Mystic rises in pitch, the Warden braces, and the Keeper answers with a low hum. Each hero has three takes of alert, pain and exertion. The cold, tired and warm breaths are shared. Each of the 11 enemy kinds has a distinct idle call. The 26 sampled cues use short nonverbal CC0 recordings, with pitch, timing and layers varied by role.

| Source | Path under the bake root |
|---|---|
| [80 CC0 creature SFX by rubberduck](https://opengameart.org/content/80-cc0-creature-sfx) | Unpack the Ogg files in `voices/creatures/` |
| [Grunts of male death and pain by thebardofblasphemy](https://opengameart.org/content/grunts-male-death-and-pain) | Save the WAV as `field/grunts.wav` |
| [Female Breathing heavily by OwlStorm](https://freesound.org/people/OwlStorm/sounds/151206/) | Save the [Ogg preview](https://cdn.freesound.org/previews/151/151206_140737-lq.ogg) as `field/151206_140737-lq.ogg` |
| [Breathe Running by SPAudiobooks](https://freesound.org/people/SPAudiobooks/sounds/843335/) | Save the [Ogg preview](https://cdn.freesound.org/previews/843/843335_16019975-lq.ogg) as `field/843335_16019975-lq.ogg` |

### Rebuilding effects

To rebuild the embedded bank, unpack both Kenney archives into separate folders named `impact-sounds` and `rpg-audio` under a common directory. Place `park_ambience_birds.wav`, `park_ambience_river.wav`, `park_ambience_wind.wav` `fire.wav` and `Dark_Rainy_Night(ambience).ogg` in a sibling `field` directory. Follow the command in `scripts/bake-fire-effects.ts` with FFmpeg installed, then run `node mobile/scripts/gen-native-arcade.js`. Clips already in the bank are reused, so a cue mixed only from those needs no source files. Regenerate after changing the mapped procedural cues because the bake measures each original take to match levels. The 24 kHz mono μ-law samples decode on first use. A style-specific key keeps cached renders separate.

### Shared layers

| Layer | File | Role |
|---|---|---|
| **Music synthesizer** | `shared/arcade/pixel/music-synth.ts` | Stereo 44.1 kHz physical-modeling & acoustic-inspired synth (7 Nordic instruments + wrap-around stereo hall reverb + BS.1770 LUFS normalization). |
| **Nordic score & stingers** | `shared/arcade/little-fire/music.ts` | 14 seamless looping modal tracks + 7 stereo stingers + 7 solo instrument audition demos. |
| **Adaptive music director** | `shared/arcade/little-fire/systems/music.ts` | Pure state-to-mix mapper (`computeMusicLevels`) + smooth `MusicMix` crossfader. |
| **Stereo soundscapes** | `shared/arcade/pixel/ambience.ts` | 17 seamless ambient beds with `renderAmbienceStereo` (decorrelated L/R channels) alongside mono `renderAmbienceLoop`. |
| **World sound system** | `shared/arcade/little-fire/systems/soundscape.ts` | Drives both `ambience` (beds + `AcousticSpace`) and `music` (`MusicLevels`) from live sim state. |
| **Host bridge & settings** | `shared/arcade/bridge.ts`, `shared/arcade/pixel/fx-settings.ts` | Adds `musicVolume` to `ArcadeFx` and `{ type: "music", music }` to `GameToHostMsg`. |
| **Native Apple TV / Mac host** | `prototypes/little-fire-tv/SoundEngine.swift`, `mobile/modules/native-arcade/js/NativeGame.js` | Stereo `musicMixer` (30 Hz crossfades), stereo ambience beds (`renderAmbienceStereo`), and `AVAudioUnitReverb` driven by `ambience.space`. |
| **Audio Studio debug page** | `scripts/audio-studio/` (`npm run audio:studio`) | Live browser workstation to audition presets, tracks, instruments, stingers, stereo beds, reverb spaces, and SFX headroom. |

---

## Nordic Instrument Palette (`music-synth.ts`)

| ID | Instrument | Synthesis Method | Primary Musical Role |
|---|---|---|---|
| `kraviklyra` | **Kraviklyra** (Nordic plucked lyre) | Karplus-Strong waveguide + finger-position comb + dual wooden body formants | Title hearth, Day exploration, Cozy Mode lullaby, Valhalla embers |
| `tagelharpa` | **Tagelharpa** (bowed horsehair lyre) | Detuned polyBLEP sawtooth pair + narrow-band bow rosin + 3 wooden body modes + vibrato | Nordic fifth drones, Act II ruins lament, Night ostinato, Boss fury |
| `flute` | **Seljefløyte** (willow flute) | Pure fundamental + warm 2nd/3rd harmonics + onset breath chiff + pitch bloom | Dawn clearing, Cozy Mode lullaby, Winter air, Cavern sighs |
| `lur` | **Bronze Lur** (Viking war horn) | Formant-filtered brass sawtooth + authentic ~25-cent flat-to-true pitch scoop | Dusk warnings, Night raid calls, Boss fanfares, Valhalla, Act banners |
| `drum` | **War Drums & Percussion** | Circular membrane pitch-drop (`deep` taiko, `mid` bodhrán), wooden `rim`, bone `shaker` | Night Shieldwall combat, Boss stomps, Crypt ritual thud, Valhalla march |
| `drone` | **Nordic Choir / Organum Pad** | Detuned stereo harmonics shaped through dark vocal formants (`oo`, `ah`, `mm`) | Title Valhalla, Burned Village, Winter stillness, Cavern/Crypt, Boss |
| `chime` | **Hearth / Frost Chime** | Crystalline inharmonic bell partials (1, 2.0, 2.76, 4.07) | Cozy Mode sparkle, Act IV Long Winter, Cavern springs, Relic stinger |

---

## Adaptive Soundtrack (`little-fire/music.ts`)

All tracks share a **D / A modal tonal center** (D Dorian, D Aeolian, A Aeolian, D Phrygian) so crossfades between any two game states stay harmonically cohesive.

| Track ID | Title | Mode · BPM · Bars | Target LUFS | When it plays |
|---|---|---|---:|---|
| `title` | Hearth in the Pines | D Dorian · 68 · 8 | −25 | Title screen (standard camp) |
| `title-valhalla` | Embers of Valhalla | D Phrygian · 64 · 8 | −24 | Title screen with Valhalla toggle active |
| `day` | Sunlit Clearing | D Major · 78 · 12 | −26 | Act I & III bright daytime exploration |
| `village` | Hearth & Timber | G Major · 106 · 8 | −25 | Act I standing village (lively Nordic folk jig) |
| `day-ruins` | Ashes of the Village | D Aeolian · 66 · 8 | −26 | Act II daytime (smouldering village) |
| `day-winter` | The Long Winter | A Aeolian · 62 · 8 | −27 | Act IV daytime or snowy weather |
| `cozy` | By the Hearth | G Major · 70 · 8 | −25 | Cozy Mode beside the campfire penguins |
| `dusk` | Long Shadows | D Aeolian · 76 · 8 | −25 | Dusk twilight warning |
| `night-base` | The Dark Woods | D Aeolian · 92 · 8 | −26 | Night base pulse (phase-locked with `night-combat`) |
| `night-combat` | Shieldwall | D Aeolian · 92 · 8 | −24 | Fades in smoothly over `night-base` as `danger` rises |
| `boss` | The Cinder Titan | D Phrygian · 104 · 8 | −23 | Active Titan / Cavern Guardian fight (phase-locked with `boss-enraged`) |
| `boss-enraged` | Cinder Fury | D Phrygian · 104 · 8 | −23 | Fades in over `boss` when boss HP < 50% |
| `cave` | Gloomstone Cavern | A Aeolian · 60 · 8 | −27 | Underground cavern rooms |
| `cave-sanctuary` | Spring Basin | D Lydian · 66 · 8 | −26 | Cavern sanctuaries (Spring Basin, Quiet Grotto) & cleared boss chambers |
| `crypt` | The Sunken Crypt | A Phrygian · 58 · 8 | −26 | Deep crypt & sanctum |
| `valhalla` | Ashen Realm | D Phrygian · 84 · 8 | −24 | Valhalla / Afterlife daytime & dusk |

### Musical Stingers (−21 LUFS, stereo, auto-ducks music to 28%)

| Stinger ID | Trigger |
|---|---|
| `sting-victory` | Titan slain, Cave Boss slain, Cavern Guardian slain, Hearth Ward (Night 6), Cinder Trial won (Night 12), Epilogue card |
| `sting-act` | Act I–IV opening story cards |
| `sting-valhalla` | Valhalla unlock card |
| `sting-oath` | Swearing a Valhalla oath |
| `sting-relic` | Claiming a relic from a cavern boss chest |
| `sting-level` | Hero level-up / armor & class skill unlock at dawn |
| `sting-gameover` | Run ended (fire extinguished or hero fallen) |

When a cavern boss chamber is cleared (`space === "chamber"`, no living boss), music eases down to quiet `cave` stillness (`0.38`) while you open the relic chest instead of returning to tense `crypt` music.

---

## Stereo Soundscape Beds (`pixel/ambience.ts`)

Original 11 beds (`fire`, `wind`, `tension`, `dread`, `surf`, `river`, `rain`, `night`, `cave`, `crypt`, `boss`) plus **6 new Nordic beds**:

- `blizzard` (−31 LUFS) — howling alpine gale with sweeping resonant whistle and icy grit
- `snow` (−36 LUFS) — hushed muffled winter air with subtle crystalline drift
- `mist` (−36 LUFS) — damp, still valley air with a low hollow breath
- `ash` (−33 LUFS) — Act II smouldering village ruins with sparse ember pops
- `marsh` (−35 LUFS) — Peat Hollow damp reeds and distant marsh frogs
- `valhalla` (−32 LUFS) — deep volcanic rumble and drifting bright embers (also active on Title in Valhalla mode)

`renderAmbienceStereo` renders decorrelated left and right channels with offset LFO phases so beds envelop the listener on Mac, Apple TV, and Desktop speakers.

---

## Using the Interactive Audio Studio

```bash
npm run audio:studio
```

Opens `http://127.0.0.1:4180/` (backed by `esbuild --watch`, so edits to `music-synth.ts`, `music.ts`, or `ambience.ts` take effect on browser refresh):

1. **Test full game moods:** Click any of the 14 Scene Presets and drag **Danger** (`0..6`) or toggle **Boss Enraged** to verify adaptive layering and crossfades.
2. **Tune individual timbres:** Use the **Nordic Instrument Lab** to audition each voice solo.
3. **Check mix headroom:** Fire **Stingers** and **Test SFX** over an active Scene Preset and switch **Acoustic Space** (`open`, `ruins`, `cave`, `crypt`, `chamber`) to hear room reverb in context.
4. **Inspect loudness:** Each music track card displays its measured integrated LUFS and peak dBFS on first render, alongside the header's live stereo oscilloscope and peak meter.

### Build-Time Audio Baking (Apple TV & Mac)

Because tvOS runs `JavaScriptCore` without a JIT, `scripts/bake-little-fire-audio.mjs` pre-bakes all 14 stereo 44.1 kHz music tracks, 7 stingers, and 17 stereo ambience beds on your Mac into `prototypes/little-fire-tv/AudioAssets/` (~8 MB total of `.m4a` AAC via Apple `afconvert`), gated by a SHA-256 hash of the audio sources (`manifest.json`):

```bash
# Hash-gated bake (~15 ms when unchanged, ~8 s when audio sources change)
npm run audio:bake

# Force a clean re-bake
node scripts/bake-little-fire-audio.mjs --force

# Unit tests (LUFS targets, peak ceilings, seamless stereo loops, director state mapping)
npx vitest run shared/arcade/little-fire/music.test.ts shared/arcade/pixel/ambience.test.ts

# Rebuild NativeGame.js, bake AudioAssets if needed, and verify macOS Metal + SoundEngine.swift compilation
node scripts/run-little-fire-tv.js --build-only
```

`ALittleFireTV.xcodeproj` bundles `AudioAssets` as a folder reference into `ALittleFireTV.app/AudioAssets/`, so Apple TV loads tracks instantaneously via `AVAudioFile` on frame 1 (falling back to runtime JS synthesis if the folder is absent).

---

## 5.1 / 7.1 / HomePod Atmos Spatial Audio (`SoundEngine.swift`)

On Apple TV (`tvOS`) and macOS, `SoundEngine.swift` automatically adapts to whatever audio route is connected:

- **Session & channel discovery (tvOS):** Activates `AVAudioSession` with `.playback`, `setSupportsMultichannelContent(true)`, and `setPreferredOutputNumberOfChannels(min(maximumOutputNumberOfChannels, 8))` before building the graph, so HomePod Home Theater (Dolby Atmos), 5.1/7.1 HDMI receivers, AirPods Spatial Audio, and stereo TV speakers all get their native layout automatically.
- **3D Spatializer (`AVAudioEnvironmentNode`, `.auto` rendering):**
  - Every world SFX cue carries relative 3D `(dx, dy, dz)` coordinates from the hero (`soundscape.ts`), mapped into Apple's 3D listener space (`+X` right, `+Y` elevation/height, `-Z` north/front, `+Z` south/rear surrounds).
  - `environment.reverbParameters` renders cavern, crypt, ruins, and boss-chamber acoustics natively across all surround channels.
  - On multichannel routes (`> 2` channels), world-anchored beds (`fire`, `river`, `surf`) are downmixed to mono and positioned in 360° 3D space (`pan`, `dirY`) so walking past the hearth or river moves them smoothly from front to rear speakers.
  - Enveloping beds (`wind`, `rain`, `blizzard`, `cave`, `crypt`, `valhalla`) and Nordic music/stingers stay wide stereo across the front soundstage.

## World auditions

Run `npm run audio:studio` and open the local URL it prints. Under **World auditions**, choose a six-second hero or enemy action, or a 30-second scene. Hero and armour affect the walking sequences. The surface picker sets the footsteps even in winter and caves. Choose an enemy for its approach, attack, wound and death. The distance and obstruction controls affect the entire effects sequence.

Compare **All layers**, **Base only** and **New details only**. The same timeline and take indices are used for each pass. Base excludes the new physical details and vocal reactions. These are scripted references, not gameplay recordings. Turn off scene music and ambience to isolate effects. The readout measures dry effects before reverb, bus levels and limiting. Scene beds continue after the sequence finishes until you use **Stop All**.

The cue recipes live in `shared/arcade/little-fire/foley.ts`. They use the existing ambient mastering target and low playback priority. The shared sound system handles placement, equipment cadence, pack movement and warning suppression. The music and ambience bake is unchanged. Check levels with `npm run audio:meter -- --filter amb-` and `npm run audio:meter -- --filter voice-`.

For a gameplay check, walk from water onto a bridge, approach a working camp by day, then repeat at night. Listen for a change from work to quiet, the direction of an approaching foe, and a clear attack warning during a storm. Check the same route on speakers and headphones with the sound-cue overlay enabled.

## Hybrid effects

Under **Sample audition**, select an audio file from disk. The Studio decodes it locally, averages the channels to mono and uses up to four seconds. Select a physical effect to layer with it or enable Grains for a seeded cloud of short slices. This preview does not save the clip or add it to a game build.

In code, pass a `Sample` containing mono float PCM and its source rate to `sampleSlice` or `grains` in `shared/arcade/pixel/synth.ts`. Both produce tones that can be combined with oscillators and filtered noise. The existing envelope accepts a sustain stage with decay time, sustain fraction and release time. Use `cutTo` on a filtered sample or oscillator for a cutoff sweep. See `foley.ts` for the wood and metal resonance banks and the seeded debris texture.

The reference SFX rate is 44.1 kHz. Web Audio renders at its context rate. Long runtime ambience loops on mobile and desktop retain 22.05 kHz. See [audio mastering](audio-mastering.md) for the combat benchmark and counter definitions.

### Bridges and settlement voices

Wooden decks use the hero's height in caves so walking underneath still sounds like the floor or water. The plank knock and lower timber impact share a single footstep voice. A separate creak timer lets the first step flex the bridge even when a gear sound has just played.

Original keeps the synthesised vowel sequence. Recorded and Hybrid use up to five syllables with role-specific pacing. Hybrid keeps the synthetic voice about 24 dB below the recording before mastering. The six roles share two speech sources. They use different registers and timing. Village replies stop during nearby dialogue or danger.

For the CC0 sources below, convert Ogg to WAV with ffmpeg before baking. Keep Kenney's folder names and save each Freesound preview as its numeric ID in the field folder.

- [Kenney Voiceover Pack](https://lpc.opengameart.org/content/voiceover-pack-40-lines) — extract Male and Female into the voices folder and convert round, level, mission_completed, go, 2, ready and 9 in place to matching WAV filenames.
- [Thinking by daalvinz](https://freesound.org/people/daalvinz/sounds/394231/), [three hums by kanyonwyvern](https://freesound.org/people/kanyonwyvern/sounds/727359/) and [question by esperar](https://freesound.org/people/esperar/sounds/170768/).
- [Laugh by OwlStorm](https://freesound.org/people/OwlStorm/sounds/151223/), [laugh by JotrainG](https://freesound.org/people/JotrainG/sounds/720133/) and [cough by aldenroth2](https://freesound.org/people/aldenroth2/sounds/272029/).
