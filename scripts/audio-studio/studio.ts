/**
 * Browser client for A Little Fire — Nordic Audio Studio.
 * Imports the real shared TypeScript audio engines directly so any edit
 * rebuilds immediately on refresh.
 */
import { AUDIO_STYLES, AUDIO_STYLE_LABELS, DEFAULT_ARCADE_FX } from "@cairn/shared/arcade/pixel/fx-settings";
import { audition, walks, type Audition } from "./audition";
import { ARMOR_IDS } from "@cairn/shared/arcade/little-fire/equipment";
import { HERO_SPECS } from "@cairn/shared/arcade/little-fire/models";
import { FOLEY } from "@cairn/shared/arcade/little-fire/foley";
import { FOES } from "@cairn/shared/arcade/little-fire/foes";
import { SPACES, type AcousticSpace } from "@cairn/shared/arcade/pixel/acoustics";
import {
  AMBIENCE_LAYERS,
  LAYER_GAIN,
  renderAmbienceStereo,
  type AmbienceLayer,
  type AmbienceLevels,
} from "@cairn/shared/arcade/pixel/ambience";
import { integratedLoudness, peakLinear } from "@cairn/shared/arcade/pixel/loudness";
import { MASTER_RENDER_GAIN } from "@cairn/shared/arcade/pixel/mastering";
import { MUSIC_RATE, type NordicInstrument, type StereoPcm } from "@cairn/shared/arcade/pixel/music-synth";
import { RATE, soundTakes } from "@cairn/shared/arcade/pixel/sound";
import { grains, MAX_EFFECT_SECONDS, peakOf, renderImpulse, renderPcm, sampleSlice, type Sample } from "@cairn/shared/arcade/pixel/synth";
import {
  MUSIC_META,
  MUSIC_STINGERS,
  MUSIC_TRACKS,
  STINGER_META,
  renderInstrumentDemo,
  renderMusicStinger,
  renderMusicTrack,
  type MusicStingerId,
  type MusicTrackId,
} from "@cairn/shared/arcade/little-fire/music";
import {
  computeMusicLevels,
  type MusicDirectorInput,
  type MusicLevels,
} from "@cairn/shared/arcade/little-fire/systems/music";

// ---------------------------------------------------------------------------
// Web Audio graph
// ---------------------------------------------------------------------------
let ac: AudioContext | null = null;
let masterGain: GainNode | null = null;
let musicBus: GainNode | null = null;
let musicDuck: GainNode | null = null;
let ambBus: GainNode | null = null;
let sfxBus: GainNode | null = null;
let analyser: AnalyserNode | null = null;
const reverbRooms = new Map<AcousticSpace, { conv: ConvolverNode; wet: GainNode }>();
let currentSpace: AcousticSpace = "open";

function ensureAudio(): AudioContext {
  if (ac) {
    if (ac.state === "suspended") void ac.resume();
    return ac;
  }
  ac = new AudioContext({ sampleRate: MUSIC_RATE });
  const limiter = ac.createDynamicsCompressor();
  limiter.threshold.value = -4;
  limiter.knee.value = 3;
  limiter.ratio.value = 16;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.12;

  masterGain = ac.createGain();
  masterGain.gain.value = 0.95;

  analyser = ac.createAnalyser();
  analyser.fftSize = 1024;

  musicBus = ac.createGain();
  musicBus.gain.value = Number((document.getElementById("vol-music") as HTMLInputElement).value);
  musicDuck = ac.createGain();
  musicDuck.gain.value = 1;
  musicBus.connect(musicDuck).connect(masterGain);

  ambBus = ac.createGain();
  ambBus.gain.value = Number((document.getElementById("vol-amb") as HTMLInputElement).value);
  ambBus.connect(masterGain);

  sfxBus = ac.createGain();
  sfxBus.gain.value = Number((document.getElementById("vol-sfx") as HTMLInputElement).value);
  sfxBus.connect(masterGain);

  masterGain.connect(limiter).connect(analyser).connect(ac.destination);
  startMeterLoop();
  return ac;
}

function getRoom(space: AcousticSpace): { conv: ConvolverNode; wet: GainNode } {
  const ctx = ensureAudio();
  const hit = reverbRooms.get(space);
  if (hit) return hit;
  const [l, r] = renderImpulse(SPACES[space], ctx.sampleRate);
  const ir = ctx.createBuffer(2, l.length, ctx.sampleRate);
  ir.getChannelData(0).set(l);
  ir.getChannelData(1).set(r);
  const conv = ctx.createConvolver();
  conv.normalize = false;
  conv.buffer = ir;
  const wet = ctx.createGain();
  wet.gain.value = space === currentSpace ? SPACES[space].wet : 0;
  conv.connect(wet).connect(sfxBus!);
  const made = { conv, wet };
  reverbRooms.set(space, made);
  return made;
}

function setSpace(space: AcousticSpace): void {
  currentSpace = space;
  if (!ac) return;
  getRoom(space);
  for (const [k, r] of reverbRooms) {
    r.wet.gain.setTargetAtTime(k === space ? SPACES[k].wet : 0, ac.currentTime, 0.2);
  }
}

function stereoToBuffer(ctx: AudioContext, pcm: StereoPcm): AudioBuffer {
  const buf = ctx.createBuffer(2, pcm.left.length, pcm.rate);
  buf.getChannelData(0).set(pcm.left);
  buf.getChannelData(1).set(pcm.right);
  return buf;
}

function measureStats(pcm: StereoPcm): { lufs: number; peakDb: number } {
  const n = pcm.left.length;
  const mono = new Float32Array(n);
  for (let i = 0; i < n; i++) mono[i] = (pcm.left[i] + pcm.right[i]) * 0.5;
  const lufs = integratedLoudness(mono, pcm.rate);
  const peak = Math.max(peakLinear(pcm.left), peakLinear(pcm.right));
  return { lufs, peakDb: peak > 0 ? 20 * Math.log10(peak) : -Infinity };
}

// ---------------------------------------------------------------------------
// Music track playback (with phase-locked sync groups)
// ---------------------------------------------------------------------------
const musicBuffers = new Map<MusicTrackId, { buf: AudioBuffer; lufs: number; peakDb: number }>();
const musicNodes = new Map<MusicTrackId, { src: AudioBufferSourceNode; gain: GainNode; startedAt: number }>();
const musicTargets = new Map<MusicTrackId, number>();

function getMusicBuffer(id: MusicTrackId): { buf: AudioBuffer; lufs: number; peakDb: number } {
  const hit = musicBuffers.get(id);
  if (hit) return hit;
  const ctx = ensureAudio();
  const pcm = renderMusicTrack(id, ctx.sampleRate);
  const stats = measureStats(pcm);
  const entry = { buf: stereoToBuffer(ctx, pcm), ...stats };
  musicBuffers.set(id, entry);
  const metaEl = document.getElementById(`meta-${id}`);
  if (metaEl) {
    metaEl.textContent = `${stats.lufs.toFixed(1)} LUFS · ${stats.peakDb.toFixed(1)} dBFS`;
  }
  return entry;
}

function setMusicLevel(id: MusicTrackId, level: number, tau = 0.6): void {
  const clamped = Math.max(0, Math.min(1, level));
  musicTargets.set(id, clamped);
  updateTrackCardUI(id, clamped);
  if (clamped <= 0.005) {
    const node = musicNodes.get(id);
    if (node && ac) {
      node.gain.gain.setTargetAtTime(0, ac.currentTime, tau * 0.6);
      const ref = node;
      setTimeout(() => {
        if ((musicTargets.get(id) ?? 0) <= 0.005 && musicNodes.get(id) === ref) {
          try { ref.src.stop(); } catch { /* noop */ }
          ref.src.disconnect();
          ref.gain.disconnect();
          musicNodes.delete(id);
        }
      }, Math.round(tau * 2600));
    }
    return;
  }
  const ctx = ensureAudio();
  let node = musicNodes.get(id);
  if (!node) {
    const { buf } = getMusicBuffer(id);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(musicBus!);

    // Phase-lock with any active track in the same syncGroup (night-base/night-combat, boss/boss-enraged).
    let offset = 0;
    const group = MUSIC_META[id].syncGroup;
    if (group) {
      for (const [otherId, otherNode] of musicNodes) {
        if (MUSIC_META[otherId].syncGroup === group) {
          offset = (ctx.currentTime - otherNode.startedAt) % buf.duration;
          break;
        }
      }
    }
    src.start(0, offset);
    node = { src, gain, startedAt: ctx.currentTime - offset };
    musicNodes.set(id, node);
  }
  node.gain.gain.setTargetAtTime(clamped, ctx.currentTime, tau);
}

// ---------------------------------------------------------------------------
// Stereo ambience playback
// ---------------------------------------------------------------------------
const bedBuffers = new Map<AmbienceLayer, AudioBuffer>();
const bedNodes = new Map<AmbienceLayer, { src: AudioBufferSourceNode; gain: GainNode }>();
const bedTargets = new Map<AmbienceLayer, number>();

function getBedBuffer(layer: AmbienceLayer): AudioBuffer {
  const hit = bedBuffers.get(layer);
  if (hit) return hit;
  const ctx = ensureAudio();
  const pcm = renderAmbienceStereo(layer, undefined, ctx.sampleRate);
  const buf = stereoToBuffer(ctx, pcm);
  bedBuffers.set(layer, buf);
  return buf;
}

function setBedLevel(layer: AmbienceLayer, level: number, tau = 0.25): void {
  const clamped = Math.max(0, Math.min(1, level));
  bedTargets.set(layer, clamped);
  updateBedCardUI(layer, clamped);
  const gainTarget = clamped * (LAYER_GAIN[layer] ?? 1);
  if (clamped <= 0.005) {
    const node = bedNodes.get(layer);
    if (node && ac) {
      node.gain.gain.setTargetAtTime(0, ac.currentTime, tau);
      const ref = node;
      setTimeout(() => {
        if ((bedTargets.get(layer) ?? 0) <= 0.005 && bedNodes.get(layer) === ref) {
          try { ref.src.stop(); } catch { /* noop */ }
          ref.src.disconnect();
          ref.gain.disconnect();
          bedNodes.delete(layer);
        }
      }, 900);
    }
    return;
  }
  const ctx = ensureAudio();
  let node = bedNodes.get(layer);
  if (!node) {
    const buf = getBedBuffer(layer);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(ambBus!);
    src.start(0, (AMBIENCE_LAYERS.indexOf(layer) * 1.37) % buf.duration);
    node = { src, gain };
    bedNodes.set(layer, node);
  }
  node.gain.gain.setTargetAtTime(gainTarget, ctx.currentTime, tau);
}

// ---------------------------------------------------------------------------
// Stingers, instruments & SFX
// ---------------------------------------------------------------------------
function playStereoOneShot(pcm: StereoPcm, duckMusicSec = 0): void {
  const ctx = ensureAudio();
  const src = ctx.createBufferSource();
  src.buffer = stereoToBuffer(ctx, pcm);
  src.connect(sfxBus!);
  if (duckMusicSec > 0 && musicDuck) {
    musicDuck.gain.setTargetAtTime(0.4, ctx.currentTime, 0.08);
    musicDuck.gain.setTargetAtTime(1.0, ctx.currentTime + duckMusicSec, 0.45);
  }
  src.start();
}

function playSfxEvent(event: string): void {
  const takes = soundTakes(event);
  if (!takes.length) return;
  const ctx = ensureAudio();
  const take = takes[Math.floor(Math.random() * takes.length)];
  const pcm = renderPcm(take, MASTER_RENDER_GAIN, RATE);
  const buf = ctx.createBuffer(1, pcm.length, RATE);
  buf.getChannelData(0).set(pcm);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const gain = ctx.createGain();
  gain.gain.value = 0.85;
  src.connect(gain);
  gain.connect(sfxBus!);
  gain.connect(getRoom(currentSpace).conv);
  src.start();
}

// ---------------------------------------------------------------------------
// Scene Presets (Game State Simulator)
// ---------------------------------------------------------------------------
interface ScenePreset {
  id: string;
  label: string;
  musicInput: MusicDirectorInput;
  ambience: AmbienceLevels;
  space: AcousticSpace;
}

const PRESETS: ScenePreset[] = [
  {
    id: "title",
    label: "Title (Camp)",
    musicInput: { state: "title", phase: "day", act: 1, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { fire: 0.55, wind: 0.25 },
    space: "open",
  },
  {
    id: "title-valhalla",
    label: "Title (Valhalla)",
    musicInput: { state: "title", phase: "day", act: 1, cozyMode: false, inCave: false, space: "open", afterlife: true, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { fire: 0.62, wind: 0.25, valhalla: 0.55 },
    space: "open",
  },
  {
    id: "act1-day",
    label: "Act I · Sunlit Clearing",
    musicInput: { state: "play", phase: "day", act: 1, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { fire: 0.6, wind: 0.25, river: 0.35 },
    space: "open",
  },
  {
    id: "act1-village",
    label: "Act I · Standing Village",
    musicInput: { state: "play", phase: "day", act: 1, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false, inVillage: true },
    ambience: { fire: 0.55, wind: 0.2 },
    space: "open",
  },
  {
    id: "storm",
    label: "Village · Summer Storm",
    musicInput: { state: "play", phase: "dusk", act: 1, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false, inVillage: true },
    ambience: { rain: 1, wind: .7, fire: .32, river: .25 },
    space: "open",
  },
  {
    id: "cozy",
    label: "Cozy Mode (Penguin)",
    musicInput: { state: "play", phase: "dusk", act: 1, cozyMode: true, inCave: false, space: "open", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { fire: 0.92, wind: 0.2, river: 0.22, night: 0.3 },
    space: "open",
  },
  {
    id: "act2-ruins",
    label: "Act II · Burned Village",
    musicInput: { state: "play", phase: "day", act: 2, cozyMode: false, inCave: false, space: "ruins", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { ash: 0.72, wind: 0.4, fire: 0.3 },
    space: "ruins",
  },
  {
    id: "dusk",
    label: "Dusk Warning",
    musicInput: { state: "play", phase: "dusk", act: 1, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { fire: 0.55, wind: 0.35, night: 0.35, tension: 0.15 },
    space: "open",
  },
  {
    id: "night-patrol",
    label: "Night · Quiet Woods",
    musicInput: { state: "play", phase: "night", act: 1, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 0.5, bossActive: false, bossEnraged: false, winter: false },
    ambience: { fire: 0.65, wind: 0.35, night: 0.75, tension: 0.3 },
    space: "open",
  },
  {
    id: "night-raid",
    label: "Night · Shieldwall Raid",
    musicInput: { state: "play", phase: "night", act: 2, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 4.5, bossActive: false, bossEnraged: false, winter: false },
    ambience: { fire: 0.7, rain: 0.85, wind: 0.75, tension: 0.75, dread: 0.45 },
    space: "open",
  },
  {
    id: "boss",
    label: "Boss · Cinder Titan",
    musicInput: { state: "play", phase: "night", act: 3, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 5, bossActive: true, bossEnraged: false, winter: false },
    ambience: { fire: 0.65, wind: 0.8, rain: 0.85, boss: 0.7, dread: 0.55 },
    space: "open",
  },
  {
    id: "cave",
    label: "Act III · Gloomstone Cave",
    musicInput: { state: "play", phase: "day", act: 3, cozyMode: false, inCave: true, space: "cave", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { cave: 0.75, surf: 0.35, fire: 0.3 },
    space: "cave",
  },
  {
    id: "cave-sanctuary",
    label: "Cave · Spring Basin Sanctuary",
    musicInput: { state: "play", phase: "day", act: 3, cozyMode: false, inCave: true, space: "cave", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false, caveSanctuary: true },
    ambience: { cave: 0.45, surf: 0.55, fire: 0.3 },
    space: "cave",
  },
  {
    id: "crypt",
    label: "Act III · Sunken Crypt",
    musicInput: { state: "play", phase: "day", act: 3, cozyMode: false, inCave: true, space: "crypt", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { crypt: 0.8, cave: 0.3, fire: 0.25 },
    space: "crypt",
  },
  {
    id: "sluice",
    label: "Gloomstone · Underground Water",
    musicInput: { state: "play", phase: "day", act: 3, cozyMode: false, inCave: true, space: "cave", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { cave: .76, river: .45 },
    space: "cave",
  },
  {
    id: "winter",
    label: "Act IV · Long Winter",
    musicInput: { state: "play", phase: "day", act: 4, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 0, bossActive: false, bossEnraged: false, winter: true },
    ambience: { snow: 0.7, wind: 0.45, fire: 0.5 },
    space: "open",
  },
  {
    id: "blizzard",
    label: "Act IV · Blizzard Night",
    musicInput: { state: "play", phase: "night", act: 4, cozyMode: false, inCave: false, space: "open", afterlife: false, danger: 3.5, bossActive: false, bossEnraged: false, winter: true },
    ambience: { blizzard: 0.95, snow: 0.4, fire: 0.7, tension: 0.6 },
    space: "open",
  },
  {
    id: "valhalla",
    label: "Valhalla · Ashen Realm",
    musicInput: { state: "play", phase: "day", act: 5, cozyMode: false, inCave: false, space: "open", afterlife: true, danger: 0, bossActive: false, bossEnraged: false, winter: false },
    ambience: { valhalla: 0.75, fire: 0.65, ash: 0.45 },
    space: "open",
  },
];

let activePreset: ScenePreset | null = null;

function applyDirectorFromPreset(): void {
  if (!activePreset) return;
  const danger = Number((document.getElementById("sim-danger") as HTMLInputElement).value);
  const enraged = (document.getElementById("sim-enraged") as HTMLInputElement).checked;
  const levels: MusicLevels = computeMusicLevels({
    ...activePreset.musicInput,
    danger,
    bossEnraged: enraged,
  });
  for (const id of MUSIC_TRACKS) {
    setMusicLevel(id, levels[id] ?? 0, 0.7);
  }
  const activeNames = MUSIC_TRACKS.filter((id) => (levels[id] ?? 0) > 0.01)
    .map((id) => `${id}:${(levels[id]! * 100).toFixed(0)}%`)
    .join(" + ");
  const statusEl = document.getElementById("director-status");
  if (statusEl) statusEl.textContent = `Director → ${activeNames || "silent"}`;
}

function activatePreset(preset: ScenePreset): void {
  activePreset = preset;
  document.querySelectorAll("#preset-grid button").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-id") === preset.id);
  });
  const dangerSlider = document.getElementById("sim-danger") as HTMLInputElement;
  dangerSlider.value = String(preset.musicInput.danger);
  document.getElementById("sim-danger-val")!.textContent = preset.musicInput.danger.toFixed(1);
  (document.getElementById("sim-enraged") as HTMLInputElement).checked = preset.musicInput.bossEnraged;
  (document.getElementById("sim-space") as HTMLSelectElement).value = preset.space;
  setSpace(preset.space);
  applyDirectorFromPreset();
  for (const layer of AMBIENCE_LAYERS) {
    setBedLevel(layer, preset.ambience[layer] ?? 0, 0.35);
  }
}

// ---------------------------------------------------------------------------
// UI wiring
// ---------------------------------------------------------------------------
function updateTrackCardUI(id: MusicTrackId, level: number): void {
  const card = document.getElementById(`track-${id}`);
  const slider = document.getElementById(`slider-${id}`) as HTMLInputElement | null;
  const btn = document.getElementById(`play-${id}`);
  if (card) card.classList.toggle("playing", level > 0.005);
  if (slider) slider.value = String(level);
  if (btn) {
    btn.textContent = level > 0.005 ? "Stop" : "Play";
    btn.classList.toggle("active", level > 0.005);
  }
}

function updateBedCardUI(layer: AmbienceLayer, level: number): void {
  const card = document.getElementById(`bed-${layer}`);
  const slider = document.getElementById(`bed-slider-${layer}`) as HTMLInputElement | null;
  const val = document.getElementById(`bed-val-${layer}`);
  if (card) card.classList.toggle("active", level > 0.005);
  if (slider) slider.value = String(level);
  if (val) val.textContent = `${Math.round(level * 100)}%`;
}

function buildUI(): void {
  // Presets
  const presetGrid = document.getElementById("preset-grid")!;
  for (const p of PRESETS) {
    const btn = document.createElement("button");
    btn.textContent = p.label;
    btn.setAttribute("data-id", p.id);
    btn.onclick = () => activatePreset(p);
    presetGrid.appendChild(btn);
  }

  // Danger & Enraged & Space controls
  const dangerSlider = document.getElementById("sim-danger") as HTMLInputElement;
  dangerSlider.oninput = () => {
    document.getElementById("sim-danger-val")!.textContent = Number(dangerSlider.value).toFixed(1);
    applyDirectorFromPreset();
  };
  (document.getElementById("sim-enraged") as HTMLInputElement).onchange = () => applyDirectorFromPreset();
  (document.getElementById("sim-space") as HTMLSelectElement).onchange = (e) => {
    setSpace((e.target as HTMLSelectElement).value as AcousticSpace);
  };

  // Master bus sliders
  (document.getElementById("vol-music") as HTMLInputElement).oninput = (e) => {
    if (musicBus && ac) musicBus.gain.setTargetAtTime(Number((e.target as HTMLInputElement).value), ac.currentTime, 0.03);
  };
  (document.getElementById("vol-amb") as HTMLInputElement).oninput = (e) => {
    if (ambBus && ac) ambBus.gain.setTargetAtTime(Number((e.target as HTMLInputElement).value), ac.currentTime, 0.03);
  };
  (document.getElementById("vol-sfx") as HTMLInputElement).oninput = (e) => {
    if (sfxBus && ac) sfxBus.gain.setTargetAtTime(Number((e.target as HTMLInputElement).value), ac.currentTime, 0.03);
  };
  let sequence: AudioBufferSourceNode | undefined;
  const stop = document.getElementById("btn-stop-all")!;
  stop.onclick = () => {
    sequence?.stop();
    sequence = undefined;
    document.getElementById("sequence-status")!.textContent = "Stopped";
    activePreset = null;
    document.querySelectorAll("#preset-grid button").forEach((b) => b.classList.remove("active"));
    for (const id of MUSIC_TRACKS) setMusicLevel(id, 0, 0.15);
    for (const layer of AMBIENCE_LAYERS) setBedLevel(layer, 0, 0.15);
    document.getElementById("director-status")!.textContent = "Stopped";
  };

  // Music track cards
  const trackList = document.getElementById("track-list")!;
  for (const id of MUSIC_TRACKS) {
    const meta = MUSIC_META[id];
    const card = document.createElement("div");
    card.className = "track-card";
    card.id = `track-${id}`;
    card.innerHTML = `
      <div class="track-top">
        <div>
          <div class="track-title">${meta.title}</div>
          <div class="track-sub">${meta.subtitle}</div>
        </div>
        <div style="display:flex; gap:5px;">
          <button id="solo-${id}" title="Solo this track">Solo</button>
          <button id="play-${id}">Play</button>
        </div>
      </div>
      <div class="track-meta">
        <span>${meta.mode} · ${meta.bpm} BPM · ${meta.bars} bars</span>
        <span id="meta-${id}">target ${meta.targetLufs} LUFS</span>
      </div>
      <div class="track-slider">
        <input id="slider-${id}" type="range" min="0" max="1" step="0.01" value="0" />
      </div>
    `;
    trackList.appendChild(card);

    document.getElementById(`play-${id}`)!.onclick = () => {
      const cur = musicTargets.get(id) ?? 0;
      setMusicLevel(id, cur > 0.005 ? 0 : 0.85, 0.3);
    };
    document.getElementById(`solo-${id}`)!.onclick = () => {
      for (const other of MUSIC_TRACKS) setMusicLevel(other, other === id ? 0.85 : 0, 0.25);
    };
    (document.getElementById(`slider-${id}`) as HTMLInputElement).oninput = (e) => {
      setMusicLevel(id, Number((e.target as HTMLInputElement).value), 0.1);
    };
  }

  // Instrument lab
  const instruments: [NordicInstrument, string][] = [
    ["kraviklyra", "Kraviklyra (Plucked Lyre)"],
    ["tagelharpa", "Tagelharpa (Bowed Lyre)"],
    ["flute", "Seljefløyte (Willow Flute)"],
    ["lur", "Bronze Lur (War Horn)"],
    ["drum", "War Drums & Rim"],
    ["drone", "Nordic Choir Drone"],
    ["chime", "Hearth / Frost Chime"],
  ];
  const instRow = document.getElementById("inst-row")!;
  for (const [inst, label] of instruments) {
    const btn = document.createElement("button");
    btn.textContent = label;
    btn.onclick = () => {
      const ctx = ensureAudio();
      playStereoOneShot(renderInstrumentDemo(inst, ctx.sampleRate), 0);
    };
    instRow.appendChild(btn);
  }

  // Stingers
  const stingerRow = document.getElementById("stinger-row")!;
  for (const id of MUSIC_STINGERS) {
    const meta = STINGER_META[id];
    const btn = document.createElement("button");
    btn.textContent = meta.title;
    btn.title = meta.use;
    btn.onclick = () => {
      const ctx = ensureAudio();
      playStereoOneShot(renderMusicStinger(id, ctx.sampleRate), meta.lengthSec * 0.7);
    };
    stingerRow.appendChild(btn);
  }

  const select = (id: string) => document.getElementById(id) as HTMLSelectElement;
  const input = (id: string) => document.getElementById(id) as HTMLInputElement;
  for (const style of AUDIO_STYLES) select("audio-style").add(new Option(AUDIO_STYLE_LABELS[style], style));
  select("audio-style").value = DEFAULT_ARCADE_FX.audioStyle;
  for (const [id, label] of [["hero", "Hero action"], ["reactions", "Hero reactions"], ["enemy", "Enemy approach"], ["field", "Field recordings"]]) {
    select("sequence").add(new Option(label, id));
  }
  for (const p of PRESETS) if (p.id in walks) select("sequence").add(new Option(p.label, p.id));
  for (const spec of Object.values(HERO_SPECS)) select("hero").add(new Option(spec.name, spec.id));
  for (const id of ARMOR_IDS) select("armor").add(new Option(id, id));
  for (const id of Object.keys(FOES)) select("foe").add(new Option(id, id));
  select("surface").add(new Option("Scene default", "auto"));
  for (const id of ["grass", "dirt", "wood", "stone", "water", "gravel", "snow"]) select("surface").add(new Option(id, id));
  document.getElementById("audition")!.onclick = () => {
    const ctx = ensureAudio();
    const mode = select("sequence").value;
    const preset = PRESETS.find(p => p.id === mode);
    sequence?.stop();
    if (!input("with-beds").checked) stop.click();
    else if (preset) activatePreset(preset);
    const pcm = audition({
      audioStyle: select("audio-style").value as Audition["audioStyle"],
      mode, hero: select("hero").value, armor: select("armor").value, surface: select("surface").value,
      foe: select("foe").value as Audition["foe"], detail: select("detail").value as Audition["detail"],
      distance: input("distance").valueAsNumber, blocked: input("blocked").checked,
    });
    const stats = measureStats(pcm);
    const src = ctx.createBufferSource();
    sequence = src;
    src.buffer = stereoToBuffer(ctx, pcm);
    src.connect(sfxBus!);
    src.connect(getRoom(currentSpace).conv);
    src.start();
    const status = document.getElementById("sequence-status")!;
    status.textContent = pcm.count ? `Dry effects · ${pcm.count} cues · ${pcm.concurrent} simultaneous peak · ${stats.lufs.toFixed(1)} LUFS · ${stats.peakDb.toFixed(1)} dBFS` : "No matching details";
    src.onended = () => {
      if (sequence === src) {
        sequence = undefined;
        status.textContent += " · Finished";
      }
    };
  };

  // Files stay in the browser and never enter the game's shared take cache.
  const file = input("sample-file");
  const preview = document.getElementById("sample-play") as HTMLButtonElement;
  const sampleStatus = document.getElementById("sample-status")!;
  let clip: Sample | undefined;
  select("sample-layer").add(new Option("Sample alone", ""));
  for (const key of Object.keys(FOLEY)) select("sample-layer").add(new Option(key, key));
  file.onchange = async () => {
    preview.disabled = true;
    clip = undefined;
    const chosen = file.files?.[0];
    if (!chosen) return;
    try {
      const decoded = await ensureAudio().decodeAudioData(await chosen.arrayBuffer());
      if (file.files?.[0] !== chosen) return;
      const rate = decoded.sampleRate;
      const pcm = new Float32Array(Math.min(decoded.length, rate * MAX_EFFECT_SECONDS));
      for (let c = 0; c < decoded.numberOfChannels; c++) {
        const input = decoded.getChannelData(c);
        for (let i = 0; i < pcm.length; i++) pcm[i] += input[i] / decoded.numberOfChannels;
      }
      if (!pcm.length) throw new Error("Empty clip");
      clip = { pcm, rate };
      sampleStatus.textContent = `${chosen.name} · ${(pcm.length / rate).toFixed(2)} s · mono`;
      preview.disabled = false;
    } catch {
      if (file.files?.[0] === chosen) sampleStatus.textContent = "Could not decode this recording.";
    }
  };
  preview.onclick = () => {
    if (!clip) return;
    const ctx = ensureAudio();
    const duration = clip.pcm.length / clip.rate;
    const parts = input("sample-grains").checked
      ? grains(clip, 0, Math.min(3.9, duration), 36, .28, 281)
      : [sampleSlice(clip, 0, 0, duration, 1, .45)];
    const layer = select("sample-layer").value;
    if (layer) parts.push(...soundTakes(layer)[0]);
    const pcm = renderPcm(parts, MASTER_RENDER_GAIN, ctx.sampleRate);
    const peak = peakOf(pcm);
    if (peak > .88) for (let i = 0; i < pcm.length; i++) pcm[i] *= .88 / peak;
    sequence?.stop();
    const src = ctx.createBufferSource();
    sequence = src;
    src.buffer = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
    src.buffer.getChannelData(0).set(pcm);
    src.connect(sfxBus!);
    src.connect(getRoom(currentSpace).conv);
    src.start();
  };

  // Test SFX & ambient one-offs
  const sfxList = [
    ...Object.keys(FOLEY),
    ...Object.values(FOES).map(foe => foe.ambientCall),
    "step-grass", "step-dirt", "step-wood", "step-stone", "step-water", "step-gravel", "step-snow",
    "fire-bow", "fire-blade", "fire-magic", "chop", "feed",
    "foe-stalker-tell", "foe-titan-slam", "hero-hurt", "penguin-noot",
    "amb-ember-pop", "amb-river-ripple", "amb-leaves", "amb-cave-drip",
    "amb-bird-chirp", "amb-owl", "amb-howl", "amb-thunder", "amb-cave-groan",
  ];
  const sfxRow = document.getElementById("sfx-row")!;
  for (const ev of sfxList) {
    const btn = document.createElement("button");
    btn.textContent = ev;
    btn.onclick = () => playSfxEvent(ev);
    sfxRow.appendChild(btn);
  }

  // Stereo soundscape beds
  const bedGrid = document.getElementById("bed-grid")!;
  const NEW_BEDS = new Set<AmbienceLayer>(["blizzard", "snow", "mist", "ash", "marsh", "valhalla"]);
  for (const layer of AMBIENCE_LAYERS) {
    const card = document.createElement("div");
    card.className = "bed-card";
    card.id = `bed-${layer}`;
    card.innerHTML = `
      <div class="bed-head">
        <span>${layer}${NEW_BEDS.has(layer) ? " ★" : ""}</span>
        <span class="bed-val" id="bed-val-${layer}">0%</span>
      </div>
      <input id="bed-slider-${layer}" type="range" min="0" max="1" step="0.01" value="0" />
    `;
    bedGrid.appendChild(card);
    (document.getElementById(`bed-slider-${layer}`) as HTMLInputElement).oninput = (e) => {
      setBedLevel(layer, Number((e.target as HTMLInputElement).value), 0.15);
    };
  }
}

// ---------------------------------------------------------------------------
// Live Oscilloscope & Peak Readout
// ---------------------------------------------------------------------------
function startMeterLoop(): void {
  const canvas = document.getElementById("scope") as HTMLCanvasElement;
  const ctx2d = canvas.getContext("2d")!;
  const readout = document.getElementById("meter-readout")!;
  const data = new Float32Array(analyser!.fftSize);

  const draw = () => {
    requestAnimationFrame(draw);
    if (!analyser) return;
    analyser.getFloatTimeDomainData(data);
    let peak = 0;
    for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
    const db = peak > 1e-5 ? (20 * Math.log10(peak)).toFixed(1) : "−∞";
    readout.textContent = `Peak ${db} dB`;

    ctx2d.fillStyle = "#1b1916";
    ctx2d.fillRect(0, 0, canvas.width, canvas.height);
    ctx2d.strokeStyle = "#e08b3e";
    ctx2d.lineWidth = 1.5;
    ctx2d.beginPath();
    const step = canvas.width / data.length;
    for (let i = 0; i < data.length; i++) {
      const x = i * step;
      const y = (0.5 - data[i] * 0.45) * canvas.height;
      if (i === 0) ctx2d.moveTo(x, y);
      else ctx2d.lineTo(x, y);
    }
    ctx2d.stroke();
  };
  draw();
}

buildUI();
