# A Little Fire on Apple TV — surround sound plan

Status: investigation done 2026-12-06, nothing committed. Next session starts with step 1 (offline harness); no device runs until it passes.

## What we know (A19 Apple TV, "Living Room")

- The route negotiates 8 channels. The hardware layout arrives as channel descriptions, labels
  `[1, 2, 3, 4, 5, 6, 49, 51]` = L R C LFE Ls Rs **LeftTopMiddle RightTopMiddle**. The system is 5.1.2, not 7.1.
- `--speaker-test` (8-ch buffer in the hardware layout, player → main mixer) plays every channel cleanly. **Writing samples straight into the hardware layout works.** Everything that failed did something else.
- The original graph panned 3D sound into `AudioUnit_7_0`. Its rear-back pair has no speaker on 5.1.2, so most of what was behind the listener was dropped. The current code picks 5.0 when the hardware has no rear pair (`hwLabels`), which is right.
- Bus meter (`--audio-levels`, 2 s RMS): music −17…−23 dBFS, beds ≈ −29, 3D SFX −36…−40 between hits. In surround the music buries everything else.

## What failed for the music/bed rear copies, and why

| Attempt | Result | Cause |
|---|---|---|
| Mono rear copies as 3D sources behind the listener (environment node) | Faint | Panner splits a source over 4 speakers; 7.0 rear pair dropped on 5.1.2 |
| Mono player with a 1-ch layout labelled Ls | Crash: "player started when in a disconnected state" | `connect` silently failed (no connection point) |
| Stereo mixer "rear bus" with a 2-ch channel-description or bitmap layout | No rears (front pair instead) | Connection only works if made before `engine.start()`, and even then the mixer output format drops the layout (`2 ch, 48000 Hz` with no layout), so it is plain stereo → L/R |
| Rear bus → `AUConverter` with `kAudioOutputUnitProperty_ChannelMap` | Quiet once, then silent with a faint hum | Unreliable: the channel map is an output-unit property; whether AUConverter honours it, and whether AVAudioEngine keeps it across re-initialisation/format negotiation, is undocumented. Forum reports match (maps "produce no change") |

Lesson: AVAudioEngine does not reliably route a stereo or mono source to chosen speakers through mixers. It does reliably play a buffer that is already in the hardware layout.

## Plan

### 1. Offline harness first (Mac, no device)

A small macOS command-line target (swiftc, beside the prototype) that builds the real `SoundEngine` graph with
`engine.enableManualRenderingMode(.offline, format:)` using an 8-ch format with the A19's exact channel descriptions
(and variants: 5.1 `MPEG_5_1_A`, 7.1 `MPEG_7_1_C`, stereo). It plays a known music loop, a bed and an SFX placed
front/side/behind, renders a few seconds and prints RMS per output channel.

- Needs one seam in `SoundEngine`: an init option to enable manual rendering before `setupEngine()` reads the
  output format.
- Pass criteria per layout: music and beds reach Ls/Rs at the intended level (±1 dB); SFX behind lands mostly in
  Ls/Rs; nothing in the height channels 6/7 unless intended; front unchanged.
- Risk: one forum report of manual rendering outputting silence above 2 channels. If that hits, render through a
  tap on the main mixer instead.

### 2. Rear copies through an `AVAudioSourceNode` in the hardware layout

Replace the rear players, rear bus and converter with one `AVAudioSourceNode` connected to the main mixer in
the hardware output format (the path the speaker test proved). Its render block mixes the active music tracks
and beds itself: per source a stereo buffer, a playhead and a smoothed gain, written into the Ls/Rs channel
indices from `hwLabels` (Rls/Rrs on true 7.1). Swapped L/R as now for decorrelation.

- State shared with the main thread through a small lock-protected snapshot (gains, which buffers play); the
  buffers themselves are immutable once loaded.
- Removes `attachRearPair`, `ensureRearBus`, the AUConverter and the rear player bookkeeping (`ambRearPlayers`,
  `musicRearPlayers`, their buffers).
- Memory unchanged (reuses the stereo buffers already loaded for the front).

### 3. Balance

With the harness, set targets instead of ear-tuning on the TV: music bus about 6 dB below the current level on
surround (`surroundMusicTrim`, already in), rear copies at front level minus a small trim, SFX matching the stereo
mix's loudness per the mastering targets (`docs/audio-mastering.md`). Re-check `surroundGain` (1.45) once the
rear energy is real.

### 4. SFX panning

Keep `.soundField` for 3D voices on speakers. If the harness shows a source directly behind spreading too much
into the front, compare `.equalPowerPanning` (pairwise between adjacent speakers on a multichannel mixer).

### 5. Then the device

One build, `--speaker-test`, then play with `--audio-levels` and listen. Also confirm the Apple TV's Audio Format
setting (multichannel PCM vs Dolby Digital re-encode) and the receiver's surround trims.

## Current uncommitted state (`SoundEngine.swift`)

Keep: `hwLabels`/`channelLabels` and the 5.0-vs-7.0 panner choice, `spatialAlgorithm` (`.soundField`),
`--speaker-test`, `--audio-levels` (`LevelMeter` built outside the main actor; an audio-thread closure formed in
the `@MainActor` class traps), `safePlay`, `surroundMusicTrim`.
Replace in step 2: `ensureRearBus`, `attachRearPair`, the rear players.
Also uncommitted, unrelated: the cave chunk bake budget (`cave-chunks.ts`, `passes/cave/cave.ts`), which only took
cave-entry hitches from 3 to 2; the remaining stall is cave generation in the sim.

## Harness results (2026-12-06, `prototypes/little-fire-tv/SurroundHarness/run.sh`)

Built and run on the Mac. `SoundEngine` takes `manualRenderFormat:`; in manual mode the output node reports
discrete channels, so the engine uses the given layout instead (without that, 3D panning lands by index: "behind"
came out of C and LFE).

| Layout | Music / beds in Ls,Rs | SFX behind | Notes |
|---|---|---|---|
| A19 5.1.2 | **silent** | Ls −16.7, Rs −16.7 (front L/R −31.5) | 3D panning correct |
| 5.1 | **silent** | same as above | correct |
| 7.1 `MPEG_7_1_C` | **silent** | every channel ≈ −41, front = side = behind | panner falls back to omni; rear pair not detected (`hasRearPair` false) |
| stereo | n/a | L/R balanced | unchanged |

So the AUConverter rear route is dead in every layout (matches "faint hum" on the TV), the 3D effects are already
right on 5.1/5.1.2, and 7.1 needs its own fix. Step 2 (source node writing Ls/Rs) is next; the harness is its test.

## Step 2 done (2026-12-06, offline only)

`RearRenderer` (an `AVAudioSourceNode` in the hardware layout, end of `SoundEngine.swift`) replaced the rear
players, rear bus and AUConverter. The 3D panner now always pans into 5.0. Harness after the change:

| Layout | Music L / R | Music in rears | SFX behind (Ls, Rs) |
|---|---|---|---|
| A19 5.1.2 | −31.0 / −28.9 | Ls −28.2, Rs −30.3 | −16.7, −16.7 |
| 5.1 | same | Ls −28.2, Rs −30.3 | −16.7, −16.7 |
| 7.1 | same | Rls −28.2, Rrs −30.3 | −16.7, −16.7 (side pair) |

`.equalPowerPanning` was tried and is stereo-only on this mixer (nothing reaches Ls/Rs). Not yet heard on the TV.
Next: step 3 (balance) — note the harness's music is −29…−31 against SFX peaks around −17, so check the in-game
ratio with `--audio-levels` before trimming more.
