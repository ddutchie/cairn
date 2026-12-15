import { arcadeFx, type AudioStyle } from "../pixel/fx-settings";
import { scaleTones } from "../pixel/mastering";
import { cuePriority, soundTakes, TAKES, type LittleFireCue } from "../pixel/sound";
import { sampleSlice, type Sample, type Tone } from "../pixel/synth";
import { decodeClip } from "./decode-clip";
import { banks, clips } from "./effects.generated";

const decoded = new Map<string, Sample>();
const rendered = new Map<string, Tone[][]>();

// Keep the style on the key through asynchronous native renders and disk caches.
// Unmapped events share their original sound and cache entry across all styles.
export function effectKey(event: string, style: AudioStyle = arcadeFx().audioStyle): string {
  return style !== "original" && banks.has(event) ? event + "~" + style : event;
}

/** Select each native buffer before asynchronous synthesis, preserving the sim's voice take. */
export function nativeEffectKeys(list: readonly (string | LittleFireCue)[]) {
  const priorities = list.map(c => cuePriority(typeof c === "string" ? c : c.event));
  const effectKeys = list.map(c => {
    const event = typeof c === "string" ? c : c.event;
    const bank = effectKey(event);
    const take = (typeof c === "string" ? undefined : c.take) ?? (bank === event ? 0 : Math.floor(Math.random() * TAKES));
    return take ? bank + "#" + take : bank;
  });
  return { priorities, effectKeys };
}

export function effectTakes(key: string): Tone[][] {
  const separator = key.indexOf("~");
  if (separator < 0) return soundTakes(key);
  const cached = rendered.get(key);
  if (cached) return cached;
  const event = key.slice(0, separator);
  const style = key.slice(separator + 1);
  const original = soundTakes(event);
  const bank = banks.get(event);
  if (!bank || (style !== "hybrid" && style !== "recorded")) return original;
  const takes = original.map((tones, i) => {
    const take = bank[i];
    if (!take || take.layers.some(layer => !clips[layer.file])) return tones;
    const layers = take.layers.map(({ file, at, seconds, ratio, level }) => {
      let sample = decoded.get(file);
      if (!sample) {
        sample = decodeClip(clips[file]);
        decoded.set(file, sample);
      }
      return sampleSlice(sample, at, 0, seconds, ratio, level);
    });
    if (style === "recorded") return layers;
    return scaleTones([...tones, ...scaleTones(layers, take.blend)], take.trim);
  });
  rendered.set(key, takes);
  return takes;
}
