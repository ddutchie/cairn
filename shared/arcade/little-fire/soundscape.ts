/**
 * A Little Fire's distant one-off sounds: birds by day, an evening song at
 * dusk, owls, a far howl and creaking branches at night, gusts on windy days,
 * thunder in a squall, and underground falling pebbles, rock groans and a
 * moaning draught. The sim asks for the next call when its timer runs out and
 * plays it somewhere around the hero, so it gets direction, distance and the
 * room like any other cue. Pure TypeScript.
 */

import type { AcousticSpace } from "../pixel/acoustics";
import { isSnowy } from "./weather";
import type { WeatherKind } from "./sim";

export type AmbientCall =
  | "amb-ember-pop" | "amb-river-ripple" | "amb-ice"
  | "amb-leaves" | "amb-cave-drip"
  | "amb-bird-chirp" | "amb-bird-trill" | "amb-woodpecker" | "amb-evening-song"
  | "amb-owl" | "amb-howl" | "amb-branch-creak" | "amb-wind-gust" | "amb-thunder"
  | "amb-cave-pebbles" | "amb-cave-groan" | "amb-cave-moan" | "amb-crypt-settle";

export interface SoundscapeContext {
  space: AcousticSpace;
  phase: "day" | "dusk" | "night";
  weather: WeatherKind;
  /** The hero is among trees (woods, hollow). */
  wooded: boolean;
  nearHearth?: boolean;
  nearRiver?: boolean;
}

/** Weighted choices for the hero's surroundings. */
export function soundscapePool(ctx: SoundscapeContext): [AmbientCall, number][] {
  if (ctx.space === "cave") return [["amb-cave-pebbles", 2], ["amb-cave-drip", 1.5], ["amb-cave-groan", 1], ["amb-cave-moan", 1.5]];
  if (ctx.space === "crypt") return [["amb-crypt-settle", 2], ["amb-cave-moan", 2], ["amb-cave-pebbles", 1]];
  if (ctx.space === "chamber") return [["amb-cave-groan", 2], ["amb-crypt-settle", 1]];
  const pool: [AmbientCall, number][] = [];
  const rainy = ctx.weather === "squall" || ctx.weather === "storm";
  const birds = rainy || ctx.weather === "blizzard" ? 0 : ctx.weather === "snow" ? 0.4 : ctx.weather === "mist" ? 0.5 : ctx.weather === "ash" ? 0.25 : 1;
  if (ctx.phase === "day") {
    pool.push(["amb-bird-chirp", 3 * birds], ["amb-bird-trill", 2 * birds]);
    if (ctx.wooded) pool.push(["amb-woodpecker", 1 * birds]);
  } else if (ctx.phase === "dusk") {
    pool.push(["amb-evening-song", 2.5 * birds], ["amb-bird-chirp", 0.8 * birds], ["amb-owl", 0.5]);
  } else {
    pool.push(["amb-owl", 2], ["amb-howl", rainy ? 0.4 : 1]);
    if (ctx.wooded) pool.push(["amb-branch-creak", 1]);
  }
  if (!rainy && ctx.weather !== "blizzard") {
    if (ctx.nearHearth) pool.push(["amb-ember-pop", 2]);
  }
  if (ctx.nearRiver && !rainy) pool.push([isSnowy(ctx.weather) ? "amb-ice" : "amb-river-ripple", 2]);
  if (ctx.wooded && (ctx.weather === "clear" || ctx.weather === "breeze" || ctx.weather === "mist")) pool.push(["amb-leaves", 1.5]);
  if (ctx.weather === "breeze" || ctx.weather === "snow") pool.push(["amb-wind-gust", 1.5]);
  if (ctx.weather === "squall") pool.push(["amb-wind-gust", 2], ["amb-thunder", 1.5]);
  if (ctx.weather === "storm") pool.push(["amb-wind-gust", 3], ["amb-thunder", 2.5]);
  if (ctx.weather === "blizzard") pool.push(["amb-wind-gust", 4]);
  return pool.filter(([, w]) => w > 0);
}

export interface AmbientPick {
  call?: AmbientCall;
  /** Where, from the hero: angle in radians and distance in world units. */
  angle: number;
  distance: number;
  /** Ticks until the next one. */
  wait: number;
}

/** Choose the next call (if any fits) and the wait after it. `rand` returns 0..1. */
export function nextAmbientCall(ctx: SoundscapeContext, rand: () => number, previous?: AmbientCall): AmbientPick {
  const choices = soundscapePool(ctx);
  // Keep two-call pools from becoming a predictable A/B loop.
  const pool = choices.length > 2 ? choices.filter(([name]) => name !== previous) : choices;
  const total = pool.reduce((sum, [, w]) => sum + w, 0);
  let roll = rand() * total;
  let call: AmbientCall | undefined;
  for (const [name, w] of pool) {
    roll -= w;
    if (roll <= 0) {
      call = name;
      break;
    }
  }
  call ??= pool.at(-1)?.[0];
  // Underground and at night the world is quieter, so the calls come a little more often.
  const busy = ctx.space !== "open" && ctx.space !== "ruins" ? 0.75 : ctx.phase === "night" ? 0.85 : 1;
  const far = call === "amb-thunder" || call === "amb-howl";
  return {
    call,
    angle: rand() * Math.PI * 2,
    distance: far ? 150 + rand() * 50 : 70 + rand() * 110,
    wait: Math.round((240 + rand() * 420) * busy),
  };
}
