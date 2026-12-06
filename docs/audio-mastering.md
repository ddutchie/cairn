# Audio mastering (arcade synth audio)

Status: investigation started 2026-12-06 on `feat/little-fire-tv-prototype`. Nothing in the mix has
been changed yet; this page records how to measure it, what the first measurement found, and the
proposed pass. Pick it up from "Next steps".

## How the audio is made

All arcade audio is synthesised, not sampled, so every sound can be rendered and measured offline.

| Piece | Where | Notes |
|---|---|---|
| Effects (one-shots) | `shared/arcade/pixel/sound.ts` (`SOUNDS`, `soundTakes`) | Tone lists. Tactile effects get `TAKES` humanized copies. |
| Synth | `shared/arcade/pixel/synth.ts` (`renderPcm`, `RATE` = 22050) | `renderPcm(tones, gain)`: a fixed gain, no normalisation. |
| Ambience beds | `shared/arcade/pixel/ambience.ts` (`renderAmbienceLoop`, `LAYER_GAIN`, `AmbienceMix`) | Loops rendered at full scale (peaks at 0 dBFS); `LAYER_GAIN` scales them at playback. |
| Runtime cue gain | `shared/arcade/little-fire/systems/soundscape.ts` | Distance falloff, obstruction, muffle, warnings (min 0.44). |
| Desktop/web host | `renderCueWav` in `sound.ts` | Renders at gain 0.8, with muffle filter and baked room reverb. |
| Native hosts (iOS app, Apple TV) | `renderSfx` in `mobile/modules/native-arcade/js/NativeGame.js`; Apple TV playback in `prototypes/little-fire-tv/SoundEngine.swift` | Renders **take 0 only** at gain **0.55**, no reverb; muffle only lowers gain. SFX bus 0.75, ambience bus 0.85, no limiter. `SoundEngine.layerGain` is a hand copy of `LAYER_GAIN` (should import or receive it). |

## Measuring: `npm run audio:meter`

`scripts/audio-meter/meter.ts` renders every effect take and every bed with the game's own synth and
reports ITU-R BS.1770 K-weighted loudness:

- **Effects**: momentary max (loudest 400 ms window), in LUFS. Short sounds are measured as one
  window padded with silence, which is how a listener hears a blip.
- **Beds**: gated integrated loudness of one loop.
- **peak**: sample peak, dBFS. `CLIP?` marks anything above −1 dBFS.
- **vs group / vs all**: difference from the median of its name-prefix group (`foe`, `step`, `amb`,
  `voice`, `sting`…) and from all effects. `LOUD` / `QUIET` mark effects more than 9 LU from the median.
- **takes / spread**: humanized takes and the loudness range between them.

Options: `--filter <text>`, `--json`, `--wav <dir>` (write each sound for listening),
`--gain <n>` (render gain, default 0.55 as the native hosts).

The report is pre-mix: it does not include `LAYER_GAIN`, the bus volumes or runtime distance gain.
To compare a bed with effects as heard, add `20·log10(LAYER_GAIN × 0.85)` to the bed and
`20·log10(cueGain × 0.75)` to the effect (cue gain is 1 next to the source).

## First measurement (2026-12-06, render gain 0.55)

- **Effects span 37 LU**: from `sting-cave` at −24 LUFS down to `penguin-pat` at −61 and
  `step-dirt` at −57. The median is about −36.5.
- **Core combat is among the quietest sounds**: `attack`/`kill` −48, `foe-melee-strike` −49,
  `foe-melee-tell` −53. These should sit near or above the median, because they carry gameplay.
- **Ambient one-shots are among the loudest**: NPC hums (`voice-*-hum`, about −27), `amb-owl` −27,
  `amb-howl` −28 sit 9–10 LU above the median, louder than hits.
- **The UI family shares `run([...])` tones**, so `cast`/`dispel`/`flare`/`release`/`sluice`/`trick`
  all measure −51 (very quiet), while `catch`/`clear`/`done`/`secret`/`win` all measure −28.
- **Beds are rendered at full scale**: every bed peaks at 0 dBFS and measures −8 (`rain`) to −21 LUFS
  (`boss`) before `LAYER_GAIN`. After `LAYER_GAIN` × the 0.85 bus that's about −20 (rain) to −36,
  so rain and river can mask most effects. `rain` is 8.8 LU louder than the bed median.
- **Takes are consistent**: humanize spread is at most about 2 LU, so it's not a cause.

## Proposed mastering pass

1. **Loudness targets per category**, e.g. combat hits and tells −30 LUFS momentary, UI −34,
   stings −26, footsteps −40, distant ambient calls −36, voices −34; beds at their mixed level
   −34 integrated (rain and boss as the loud and quiet extremes, ±4).
   Keep the targets in a shared table (for example `shared/arcade/pixel/mastering.ts`) keyed by event or prefix.
2. **Normalise at render**: scale each rendered effect so its momentary max hits its category
   target, by measuring once at render (the meter's K-weighting code moves to `shared/` for this) or
   with a precomputed per-event trim table checked by a test. Do the same for beds, replacing the
   hand-tuned `LAYER_GAIN`.
3. **One gain chain on every host**: native and desktop render through the same function and gain
   (today 0.55 vs 0.8), and `SoundEngine.swift` stops keeping its own `layerGain` copy.
4. **Master bus**: a soft limiter, or at least a peak ceiling, on the native mix
   (`AVAudioUnitDynamicsProcessor`/`AVAudioUnitEQ`, or a limiter in the JS render), so stacked
   effects don't clip.
5. **Guard it with a test**: a vitest over the meter that fails when an event moves more than ±3 LU
   from its category target, so new sounds land mastered.
6. **Check in context**: record the mixed output during `--bench-cave` (an `AVAudioEngine` tap on
   the main mixer writing a WAV) and meter integrated loudness and peak over the run. That catches
   bed-vs-effect balance and stacking that per-sound numbers can't.

## Next steps

- [ ] Agree category targets (listen to `npm run audio:meter -- --wav /tmp/lf-audio`).
- [ ] Move K-weighting/loudness into `shared/arcade/pixel/loudness.ts`; the meter imports it.
- [ ] Per-event trims or render-time normalisation, plus the category test.
- [ ] Bed levels from targets; drop the Swift `layerGain` copy.
- [ ] Master limiter on the native mix; a capture tap for in-context metering.
