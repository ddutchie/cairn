/** Plays a game's ambient sound beds (fire, wind, water, rain, night, cave…) as looping Web Audio buffers. */

import { AMBIENCE_LAYERS, ambiencePan, AmbienceMix, renderAmbienceLoop, type AmbienceLayer, type AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import { RATE } from "@cairn/shared/arcade/pixel/sound";
import { ambienceBus, context, isMuted, setAcousticSpace } from "./sound";

const buffers = new Map<AmbienceLayer, AudioBuffer>();

/** A layer's loop, rendered the first time it is heard. */
function loop(ac: AudioContext, layer: AmbienceLayer): AudioBuffer {
  let buf = buffers.get(layer);
  if (!buf) {
    const pcm = renderAmbienceLoop(layer);
    buf = ac.createBuffer(1, pcm.length, RATE);
    buf.getChannelData(0).set(pcm);
    buffers.set(layer, buf);
  }
  return buf;
}

interface Bed {
  src: AudioBufferSourceNode;
  gain: GainNode;
  pan?: StereoPannerNode;
}

/** One running game's beds. `update` every frame; `stop` when the game closes. */
export class AmbiencePlayer {
  private readonly mix = new AmbienceMix();
  private readonly beds = new Map<AmbienceLayer, Bed>();
  private last = 0;

  update(levels: AmbienceLevels | undefined, paused: boolean): void {
    const now = performance.now();
    const dt = this.last ? Math.min(0.1, (now - this.last) / 1000) : 1 / 60;
    this.last = now;
    if (!paused) setAcousticSpace(levels?.space);
    const cur = this.mix.step(paused ? undefined : levels, isMuted(), dt);
    if (!this.beds.size && !AMBIENCE_LAYERS.some((l) => cur[l] > 0)) return;
    const ac = context();
    // Browsers keep audio suspended until a gesture; the game's first input resumes it.
    if (!ac || ac.state === "suspended") return;
    const bus = ambienceBus() ?? ac.destination;
    for (const layer of AMBIENCE_LAYERS) {
      let bed = this.beds.get(layer);
      if (!bed) {
        if (cur[layer] <= 0) continue;
        const src = ac.createBufferSource();
        src.buffer = loop(ac, layer);
        src.loop = true;
        const gain = ac.createGain();
        gain.gain.value = 0;
        const pan = typeof ac.createStereoPanner === "function" ? ac.createStereoPanner() : undefined;
        src.connect(gain);
        if (pan) gain.connect(pan).connect(bus);
        else gain.connect(bus);
        // Start each layer at its own offset so seams never coincide.
        src.start(0, (AMBIENCE_LAYERS.indexOf(layer) * 1.37) % src.buffer.duration);
        bed = { src, gain, pan };
        this.beds.set(layer, bed);
      }
      bed.gain.gain.setTargetAtTime(cur[layer], ac.currentTime, 0.05);
      bed.pan?.pan.setTargetAtTime(ambiencePan(levels, layer) ?? 0, ac.currentTime, 0.1);
    }
  }

  stop(): void {
    for (const bed of this.beds.values()) {
      try {
        bed.src.stop();
      } catch {
        // already stopped
      }
      bed.src.disconnect();
      bed.gain.disconnect();
      bed.pan?.disconnect();
    }
    this.beds.clear();
  }
}
