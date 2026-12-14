# Audio mastering (arcade synth audio)

Effects and ambience are levelled to loudness targets before host playback. The combat benchmark below tests admission to the mixer independently of the output device.

## How the audio is made

The shared synth renders oscillators, filtered noise and mono PCM slices offline. The game uses original generated PCM for granular debris. Audio Studio can also audition a local recording.

| Piece | Where | Notes |
|---|---|---|
| Effects | `shared/arcade/pixel/sound.ts` (`SOUNDS`, `soundTakes`) | Tone lists. Tactile effects get `TAKES` humanized copies. `soundTakes` applies the mastering trim, so every host gets mastered tones. |
| Synth | `shared/arcade/pixel/synth.ts` (`renderPcm`, `RATE` = 44100) | |
| Loudness | `shared/arcade/pixel/loudness.ts` | BS.1770 K-weighting at any rate, `momentaryMax`, `integratedLoudness`, `peakLinear`. |
| Mastering | `shared/arcade/pixel/mastering.ts` | `mixCategory(event)`, `CATEGORY_TARGET`, `masterTrim` (cached per event), `MASTER_RENDER_GAIN` = 0.8. |
| Beds | `shared/arcade/pixel/ambience.ts` | `renderAmbienceLoop` normalises each loop to `BED_REFERENCE_LUFS` (−20); `LAYER_GAIN` comes from `BED_TARGET_LUFS`. |
| Runtime cue gain | `shared/arcade/little-fire/systems/soundscape.ts` | Distance falloff, obstruction, muffle, warnings (min 0.44). Applied on top of mastering. |

### Hosts

All hosts render effects at `MASTER_RENDER_GAIN` and play beds at `LAYER_GAIN`, with the effects and
ambience buses at equal level, so the balance is the same everywhere.

| Host | Code | Master bus |
|---|---|---|
| Desktop / web (WebGL) | `src/components/arcade/sound.ts`, `ambience.ts` | Master 0.9 into a DynamicsCompressor limiter (−8 dB threshold, 16:1). |
| iOS app (React Native) | `mobile/src/games/pixel/arcade-audio.ts` (`renderCueWav`, `AmbienceMix`) | None: expo-audio plays files per voice. Mastered peaks stay under −1 dBFS each, and `LoudnessBudget` limits stacking. |
| Apple TV / Mac prototype | `prototypes/little-fire-tv/SoundEngine.swift`, `renderSfx`/`renderAmbience` in `mobile/modules/native-arcade/js/NativeGame.js` | Buses at 0.8 into Apple's peak limiter (`kAudioUnitSubType_PeakLimiter`). Beds arrive with `LAYER_GAIN` baked in. Native effects use the requested take and spatial room send. |

## Targets

Momentary-max LUFS of the dry effect at `MASTER_RENDER_GAIN`, before cue gain and bus volume.

| Category | Target | What |
|---|---|---|
| big | −22 | boss deaths, titan slams, collapses (`BIG` set) |
| sting | −22 | `sting-*` |
| alarm | −24 | `hurt`, `hero-hurt`, `heartbeat` |
| combat | −26 | swings, hits, kills, `foe-*` attacks and deaths, `hit-*`, `fire-*`, `impact-*`, `trap-*` |
| tell | −27 | `foe-*-tell`, `*-warn` |
| world | −28 | everything else: pickups, building, chests, other games' events |
| voice | −30 | `voice-*` |
| ui | −31 | `page`, `select`, `panel`… (`UI` set) |
| ambient | −32 | `amb-*`, `foe-ambient-*`, `water-drop-*`, `penguin-*` |
| step | −34 | footsteps |
| beds | −30 (fire) to −36 (night, dread) | `BED_TARGET_LUFS`, integrated |

Trims are capped at ±18 dB and by a −1 dBFS sample-peak ceiling. A sound that can't reach its
target inside that is a design problem: fix its tones rather than raising the cap.

## Measuring: `npm run audio:meter`

`scripts/audio-meter/meter.ts` lists every effect with its category, LUFS, target, miss, trim, peak,
takes and take spread, then every bed at its mixed level. Effects more than 3 LU off target are
marked `LOUD`/`QUIET`; anything over −1 dBFS is marked `CLIP?`.

Options: `--filter <text>`, `--json`, `--wav <dir>` (write each sound as mixed, for listening),
`--raw` (effects without their trim: what the sound design gives).

`shared/arcade/pixel/mastering.test.ts` fails when an effect is more than 3 LU off target or a bed misses its level.

## Findings

Before mastering (raw, render gain 0.55 as the native hosts used):
- Effects spanned 37 LU, from `sting-cave` at −24 to `penguin-pat` at −61.
- Combat was among the quietest (`attack`/`kill` −48, `foe-melee-strike` −49, `foe-melee-tell` −53),
  while NPC hums, owls and howls sat about 9 LU above the median.
- Beds were rendered peak-normalised (0 dBFS) at −8 (rain) to −21 LUFS, so after `LAYER_GAIN`
  rain mixed at about −19 LUFS and masked most effects.
- Hosts disagreed: native rendered at 0.55, desktop at 1 × 0.35, mobile at 0.8, and the Swift
  engine kept its own copy of `LAYER_GAIN`.

The current meter measures all 301 base effects within 3 LU of target. The automated test applies the same tolerance to every effect.

## Playback and diagnostics

Use **Debug → Sound cues** in A Little Fire. The queue line shows peak positional batch size, capacity drops and sources outside hearing range. At 40 entries ambience stops entering the batch. At 48 entries an attack warning can replace a less important effect. Centered events travel separately.

Desktop also displays active and peak voices, starts versus requests, attenuated effects, interrupted voices, rejections and the last rejection reason. Counts cover the current game mount. The overlay counts scheduled starts, so it cannot diagnose a muted device or a downstream interruption. Web Audio has 32 voices with a 6 ms fade on replacement. Expo retains 16 to bound native player threads. Both use separate decaying budgets for impacts, voices, footsteps, equipment, movement and other categories. Attacks and warnings bypass attenuation. Identical effects in the same pan bucket within 50 ms are suppressed except for player releases and chops.

The standalone Apple engine uses 32 paired direct and room slots and the shared priority order. Its `--audio-watch` logs pending keys, missed requests and interruptions. Up to eight requests per uncached key share one render. Requests older than 250 ms are discarded to prevent late bursts.

Run the 60 Hz, seed-one night-eight comparison from the repository root.

```sh
node_modules/.bin/esbuild scripts/audio-meter/combat.ts --bundle --platform=node --outfile=/tmp/alf-combat.cjs
node /tmp/alf-combat.cjs
```

The benchmark uses take zero and counts gain reductions below 60% before master limiting. It excludes device latency, reflections and pitch jitter. Use the Studio and the native surround harness for playback checks.

## Next steps

- [ ] Listen through (`npm run audio:meter -- --wav /tmp/lf-audio`) and tune `CATEGORY_TARGET` /
      `BED_TARGET_LUFS`; check category assignments of the other games' events (most fall to `world`).
- [ ] Meter the mix in context: tap the Apple TV `masterBus` during `--bench-cave`, write a WAV,
      and report integrated loudness, loudness range and peak over the run (target about −18 LUFS
      integrated for a TV game; raise bus levels if it sits well under).
- [ ] Mobile: consider a master limiter if stacked effects clip (expo-audio has no bus; would need
      rendering mixed audio or a native audio module).

### A Little Fire scene comparisons

Run from the repository root to measure six steady-state mixes. Omit the WAV argument for a report only.

```sh
node_modules/.bin/esbuild scripts/audio-meter/scenes.ts --bundle --platform=node --outfile=node_modules/.cache/audio-scenes.cjs
node node_modules/.cache/audio-scenes.cjs /tmp/little-fire-scenes.wav
```

Each six-second excerpt uses the live music director, fixed representative ambience levels and a scripted sequence of Hybrid cues. The order is bridge, village, cave, winter, night raid and enraged boss. Both WAV channels carry the same mono signal. Compare at the same playback volume. The report measures each bus and the sum before spatialisation, host limiting or reverb. It does not simulate voice stealing or crossfades.

The mix keeps village music close to conversational level and reduces the base night and boss tracks as percussion builds. The six reference scenes measured −27.8 to −24.3 LUFS integrated in mono after balancing. For changes to weather levels, update the corresponding fixture in the meter.
