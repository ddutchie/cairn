/** A whole group's game in one process, over a pretend connection: what the tests and `npm run arcade:net` play. */
import { NO_HUD } from "../../pixel/hud";
import type { HeroClass } from "../models";
import { LittleFireSim } from "../sim";
import { GuestGame } from "./guest";
import { HostGame } from "./host";
import { pack, type Rule } from "./mirror";
import { NET_EVERY, PLAYER, placeOf, ROOTS } from "./state";
import { TestNetwork, type LinkWeather } from "./test-link";

/** As Game Center measured, only worse. */
export const ROUGH: LinkWeather = { delay: 75, jitter: 40, loss: 0.05 };

const newSim = () => new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });

export function netGame(classes: readonly HeroClass[], { seed = 1, weather = ROUGH }: { seed?: number; weather?: LinkWeather } = {}) {
  const net = new TestNetwork(weather, seed), clock = () => net.now;
  const seats = classes.map((heroClass, i) => ({ id: `p${i}`, heroClass }));
  const links = seats.map(({ id }) => net.join(id));
  const hostSim = newSim(), host = new HostGame(hostSim, links[0], seed, seats, clock);
  const guests = seats.slice(1).map((_, i) => {
    const sim = newSim();
    return { sim, game: new GuestGame(sim, links[i + 1], seats[0].id, seed, classes, i + 1, clock), before: (_sim: LittleFireSim) => {} };
  });
  const game = {
    net, host, hostSim, guests,
    /** Let `ticks` pass on every device. */
    run(ticks: number, each?: (tick: number) => void): void {
      for (let i = 0; i < ticks; i++) {
        net.now += 1000 / 60;
        host.step(() => hostSim.step());
        for (const guest of guests) { guest.before(guest.sim); guest.game.step(); }
        each?.(i);
        for (const sim of [hostSim, ...guests.map(g => g.sim)]) sim.events.length = sim.soundCues.length = 0;
      }
    },
    /** Hold the host still until everything it sent has arrived and been shown. */
    settle(): void {
      // Nothing follows the last messages to make up for one lost, and trees are only looked at every other time.
      net.weather = { ...weather, loss: 0 };
      do game.run(1); while (host.tick % (NET_EVERY * 2));
      for (let i = 0; i < 240; i++) {
        net.now += 1000 / 60;
        host.resend();
        for (const { game: guest } of guests) guest.step();
      }
      net.weather = weather;
    },
  };
  return game;
}

/** Everything a guest should know, as plain data. */
export const picture = (sim: LittleFireSim): Record<string, unknown> => ({
  place: placeOf(sim),
  ...Object.fromEntries(ROOTS.map(({ name, of, rule }) => { const piece = of(sim); return [name, piece && pack(piece, rule)]; })),
  players: sim.players.map(p => pack(p, PLAYER as Rule)),
});

/** Where two pictures differ by more than a hair, as paths. */
export function differences(a: unknown, b: unknown, path = "", out: string[] = []): string[] {
  if (typeof a === "number" && typeof b === "number") {
    const turned = path.endsWith("yaw") ? Math.round((a - b) / (2 * Math.PI)) * 2 * Math.PI : 0;
    if (Math.abs(a - b - turned) > 0.06 + Math.abs(a) * 1e-5) out.push(`${path}: ${a} / ${b}`);
  } else if (a !== null && b !== null && typeof a === "object" && typeof b === "object") {
    if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length) { out.push(`${path}: ${a.length} / ${b.length} of them`); return out; }
    const byId = Array.isArray(a) && a.length && typeof (a[0] as { id?: unknown })?.id === "number";
    const sorted = (v: unknown) => byId ? [...v as { id: number }[]].sort((p, q) => p.id - q.id) : Array.isArray(v) && typeof v[0] !== "object" ? [...v as unknown[]] : v;
    const x = sorted(a) as Record<string, unknown>, y = sorted(b) as Record<string, unknown>;
    for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) differences(x[key], y[key], `${path}.${key}`, out);
  } else if (a !== b) out.push(`${path}: ${JSON.stringify(a)?.slice(0, 60)} / ${JSON.stringify(b)?.slice(0, 60)}`);
  return out;
}
