/**
 * Share a fixed number of light slots between more candidates than fit, without
 * popping: a light is dark by the time it loses its slot.
 *
 * Pure TypeScript, no DOM.
 */
import type { RigPointLight } from "./raster3d";

/** 1 well inside `max`, fading to 0 across the last `band` units before it. */
export function edgeFade(value: number, max: number, band: number): number {
  const t = (max - value) / band;
  return t >= 1 ? 1 : t <= 0 ? 0 : t;
}

/**
 * The `budget` best items (lowest score first), each with a 0..1 weight. The
 * cut is the score of the first item left out, or `limit` if that is lower, and
 * a weight falls to 0 across the last `band` units of score before it. Two
 * items trading places at the cut are both at 0, so the weights change smoothly
 * as the scores do. Pass a distance cut-off as `limit` rather than filtering
 * first: then an item appearing at the edge leaves the other weights alone.
 */
export function budgetByScore<T>(items: readonly T[], budget: number, score: (item: T) => number, band: number, limit = Infinity): { item: T; weight: number }[] {
  const ranked = items.map((item) => ({ item, s: score(item) })).sort((a, b) => a.s - b.s);
  const cut = Math.min(limit, ranked.length > budget ? ranked[Math.max(0, budget)].s : Infinity);
  const out: { item: T; weight: number }[] = [];
  for (let i = 0; i < ranked.length && i < budget; i++) {
    const weight = edgeFade(ranked[i].s, cut, band);
    if (weight > 0) out.push({ item: ranked[i].item, weight });
  }
  return out;
}

/** `budgetByScore` for point lights: returns copies dimmed by their weight. */
export function budgetLights<T extends RigPointLight>(lights: readonly T[], budget: number, score: (light: T) => number, band: number, limit = Infinity): T[] {
  return budgetByScore(lights, budget, score, band, limit).map(({ item, weight }) => ({ ...item, intensity: item.intensity * weight }));
}

/**
 * Choose which point lights cast shadows. Every light in `all` is first set to
 * cast none, so the GPU backend follows this choice instead of its default
 * (the first light). `candidates` then share `slots`, fading in and out.
 */
export function assignShadows(all: readonly RigPointLight[], candidates: readonly RigPointLight[], slots: number, score: (light: RigPointLight) => number, band: number): void {
  for (const light of all) light.shadow = 0;
  for (const { item, weight } of budgetByScore(candidates, slots, score, band)) item.shadow = weight;
}
