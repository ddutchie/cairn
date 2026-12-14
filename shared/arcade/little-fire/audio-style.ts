import { arcadeFx, type AudioStyle } from "../pixel/fx-settings";
import { scaleTones } from "../pixel/mastering";
import { soundTakes } from "../pixel/sound";
import { sampleSlice, type Sample, type Tone } from "../pixel/synth";
import { decodeClip } from "./decode-clip";
import { banks, clips } from "./kenney.generated";

const decoded = new Map<string, Sample>();
const rendered = new Map<string, Tone[][]>();

// Keep the style on the key through asynchronous native renders and disk caches.
// Unmapped events share their original sound and cache entry across all styles.
export function effectKey(event: string, style: AudioStyle = arcadeFx().audioStyle): string {
  return style !== "original" && banks.has(event) ? event + "~" + style : event;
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
    if (!take || !clips[take.file]) return tones;
    let sample = decoded.get(take.file);
    if (!sample) {
      sample = decodeClip(clips[take.file]);
      decoded.set(take.file, sample);
    }
    const layer = sampleSlice(sample, 0, 0, 2, take.ratio, take.level);
    if (style === "recorded") return [layer];
    return scaleTones([...tones, { ...layer, v: layer.v * 1.3 }], take.trim);
  });
  rendered.set(key, takes);
  return takes;
}
