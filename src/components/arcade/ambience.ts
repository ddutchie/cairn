/** Plays a game's ambient sound beds (fire, wind, tension, surf) as looping Web Audio buffers. */

import { AMBIENCE_LAYERS, ambiencePan, AmbienceMix, renderAmbienceLoop, type AmbienceLayer, type AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import { RATE } from "@cairn/shared/arcade/pixel/sound";
import { ambienceBus, context, isMuted, setAcousticSpace } from "./sound";

let buffers: Map<AmbienceLayer, AudioBuffer> | null = null;

function loops(ac: AudioContext): Map<AmbienceLayer, AudioBuffer> {
  if (buffers) return buffers;
  buffers = new Map();
  for (const layer of AMBIENCE_LAYERS) {
    const pcm = renderAmbienceLoop(layer);
    const buf = ac.createBuffer(1, pcm.length, RATE);
    buf.getChannelData(0).set(pcm);
    buffers.set(layer, buf);
  }
  return buffers;
}

/** One running game's beds. `update` every frame; `stop` when the game closes. */
export class AmbiencePlayer {
  private readonly mix = new AmbienceMix();
  private nodes: Map<AmbienceLayer, { src: AudioBufferSourceNode; gain: GainNode; pan?: StereoPannerNode }> | null = null;
  private last = 0;

  update(levels: AmbienceLevels | undefined, paused: boolean): void {
    const now = performance.now();
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    if (!paused) setAcousticSpace(levels?.space);
    const cur = this.mix.step(paused ? undefined : levels, isMuted(), dt);
    const audible = AMBIENCE_LAYERS.some((l) => cur[l] > 0);
    if (!audible && !this.nodes) return;
    const ac = context();
    if (!ac) return;
    // Browsers keep audio suspended until a gesture; the game's first input resumes it.
    if (!this.nodes) {
      if (ac.state === "suspended") return;
      const bufs = loops(ac);
      this.nodes = new Map();
      for (const layer of AMBIENCE_LAYERS) {
        const src = ac.createBufferSource();
        src.buffer = bufs.get(layer)!;
        src.loop = true;
        const gain = ac.createGain();
        gain.gain.value = 0;
        const pan = typeof ac.createStereoPanner === "function" ? ac.createStereoPanner() : undefined;
        const bus = ambienceBus() ?? ac.destination;
        src.connect(gain);
        if (pan) gain.connect(pan).connect(bus);
        else gain.connect(bus);
        // Stagger the loop starts so the layers' seams never coincide.
        src.start(0, AMBIENCE_LAYERS.indexOf(layer) * 1.37);
        this.nodes.set(layer, { src, gain, pan });
      }
    }
    ambienceBus();
    for (const [layer, n] of this.nodes) {
      n.gain.gain.setTargetAtTime(cur[layer], ac.currentTime, 0.05);
      n.pan?.pan.setTargetAtTime(ambiencePan(levels, layer) ?? 0, ac.currentTime, 0.1);
    }
  }

  stop(): void {
    if (!this.nodes) return;
    for (const n of this.nodes.values()) {
      try {
        n.src.stop();
      } catch {
        // already stopped
      }
      n.src.disconnect();
      n.gain.disconnect();
      n.pan?.disconnect();
    }
    this.nodes = null;
  }
}
