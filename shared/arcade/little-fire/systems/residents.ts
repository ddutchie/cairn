import type { NpcRole } from "../models";
import { CYCLE_FRAMES, DUSK_FRAC, NIGHT_FRAC } from "../tuning";
import { SQUARE_R, doorOf, type Village } from "./village";

export const HOUSEHOLDS = [
  { name: "Astrid", role: "keeper", accent: "#edbb67" },
  { name: "Einar", role: "smith", accent: "#ef8d54" },
  { name: "Tor", role: "wayfarer", accent: "#b6cb88" },
  { name: "Liv", role: "mystic", accent: "#e3a9e6" },
  { name: "Signe", role: "peddler", accent: "#68c8cc" },
  { name: "Leif", role: "wayfarer", accent: "#f0b86f" },
  { name: "Ida", role: "keeper", accent: "#96b7e6" },
] as const satisfies readonly { name: string; role: NpcRole; accent: string }[];

const dusk = CYCLE_FRAMES * DUSK_FRAC, night = CYCLE_FRAMES * NIGHT_FRAC;
const ramp = (t: number) => Math.min(1, Math.max(0, t));

/** Routes use the same door-to-square lanes as the ground bake. Derive position from
 * the clock so distant villagers need no ticking, navigation or saved animation state. */
export function residentsAt(v: Village, tick: number) {
  if (v.burned) return [];
  return v.cottages.flatMap((c, index) => {
    const person = HOUSEHOLDS[index];
    if (!person) return [];
    const door = doorOf(c, v);
    const x = door.x + door.nx * 3, y = door.y + door.ny * 3;
    const dx = v.x - x, dy = v.y - y, length = Math.hypot(dx, dy) || 1;
    const watch = index === 0;
    const morning = 20 + index * 32;
    const evening = night + index * 14;
    if (!watch && (tick < morning || tick > evening + 155)) return [];
    // Stay outside the trader's canopy and leave the centre walkable.
    const distance = Math.max(0, length - SQUARE_R + 1);
    // Stagger errands, pausing at each end. The watch stays out over midnight.
    const route = (tick + index * 127) % 990;
    const errand = Math.min(ramp((route - 460) / 155), ramp((915 - route) / 155));
    const meet = ramp((tick - dusk - index * 16) / 160);
    const home = ramp((tick - evening) / 155);
    const start = ramp((tick - morning) / 155);
    const travel = watch && tick < 180 ? 1 - ramp(tick / 180)
      : Math.max(meet, errand * ramp((dusk - tick) / 200)) * (watch ? 1 : 1 - home) * start;
    const walk = travel > 0 && travel < 1;
    const inward = tick >= dusk ? tick < evening
      : !(watch && tick < 180) && route < 760 && tick < dusk - 200;
    const u = travel * distance / length;
    return [{ ...person, key: c, x: x + dx * u, y: y + dy * u,
      yaw: Math.atan2(dx, dy) + (walk && !inward ? Math.PI : 0),
      walk, stride: distance * travel * .29 * (inward ? 1 : -1), working: travel === 0 && tick < dusk,
      timber: index === 2 && walk && inward, index }];
  });
}
