import { BEDS, TRAVEL, HOUSEHOLDS, tentBerth } from "./refuge";
export { HOUSEHOLDS } from "./refuge";
import { CYCLE_FRAMES, DUSK_FRAC, NIGHT_FRAC } from "../tuning";
import { SQUARE_R, doorOf, type WorkRoute, type Village, type VillageDressing } from "./village";

const dusk = CYCLE_FRAMES * DUSK_FRAC, night = CYCLE_FRAMES * NIGHT_FRAC;
const ramp = (t: number) => Math.min(1, Math.max(0, t));

/** Out and back on the same route. Start and finish at the doorstep so
 * the market errand can take over without teleporting the worker. */
function morningJob({ points, yaw, task }: WorkRoute, tick: number) {
  const back = tick > 400;
  const distance = Math.min(tick, 800 - tick) * .37;
  let left = distance;
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1], to = points[i];
    const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
    if (left < length) {
      return { x: from.x + dx * left / length, y: from.y + dy * left / length,
        yaw: Math.atan2(dx, dy) + (back ? Math.PI : 0), walk: true,
        stride: distance * .29 * (back ? -1 : 1), working: false, timber: task === "wood" && back, task: "walk" };
    }
    left -= length;
  }
  return { ...points[points.length - 1], yaw, walk: false, stride: 0, working: true, timber: false, task };
}

/** Positions derive from the clock, including while the village is off screen. */
export function residentsAt(v: Village, tick: number, dressing?: VillageDressing | null) {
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
    const shift = tick - 245 - index * 12;
    const job = dressing?.jobs[index];
    if (job && shift >= 0 && shift < 800) {
      return [{ ...person, key: c, index, ...morningJob(job, shift) }];
    }
    // Stay outside the trader's canopy and leave the centre walkable.
    const distance = Math.max(0, length - SQUARE_R + 1);
    // Stagger errands, pausing at each end. The watch stays out over midnight.
    const route = (Math.max(0, shift - 800) + index * 54) % 990;
    const errand = Math.min(ramp((route - 460) / 155), ramp((915 - route) / 155));
    const meet = ramp((tick - dusk - index * 16) / 160);
    const home = ramp((tick - evening) / 155);
    const start = ramp((tick - morning) / 155);
    const travel = watch && tick < 180 ? 1 - ramp(tick / 180)
      : Math.max(meet, errand * ramp((dusk - tick) / 200)) * (watch ? 1 : 1 - home) * start;
    const walk = travel > 0 && travel < 1;
    const inward = tick >= dusk ? tick < evening
      : !(watch && tick < 180) && route < 760 && tick < dusk - 200;
    // Come closer to Bram during the day, keeping the canopy clear at dusk.
    const steps = travel * (distance + 12 * ramp((dusk - tick) / 200) * ramp((tick - 180) / 120));
    const u = steps / length;
    return [{ ...person, key: c, x: x + dx * u, y: y + dy * u,
      yaw: Math.atan2(dx, dy) + (walk && !inward ? Math.PI : 0),
      walk, stride: steps * .29 * (inward ? 1 : -1), working: false, task: travel === 1 ? "market" : "idle",
      timber: index === 2 && walk && inward, index }];
  });
}

/** Follow the village bearing, then circle the hearth, outside the tent, to the assigned bed. */
export function localsAt(v: Village, tick: number, dressing?: VillageDressing | null) {
  if (!v.burned) return residentsAt(v, tick, dressing);
  return (v.refuge ?? []).map((elapsed, index) => {
    const bed = BEDS[index], u = elapsed / TRAVEL;
    const angle = Math.atan2(bed.y, bed.x) - v.bearing;
    const turn = Math.atan2(Math.sin(angle), Math.cos(angle));
    const at = (t: number) => {
      const a = v.bearing + turn * ramp((t - .55) / .45);
      const radius = 168 + index * 25;
      const r = Math.max(tentBerth(a), radius + (Math.hypot(bed.x, bed.y) - 11 - radius) * ramp(t / .65));
      return { x: Math.cos(a) * r, y: Math.sin(a) * r };
    };
    const { x, y } = at(u), next = at(u + .002);
    const walk = u > 0 && u < 1;
    return { ...HOUSEHOLDS[index], index, key: v.cottages[index], x, y,
      yaw: walk ? Math.atan2(next.x - x, next.y - y) : Math.atan2(-x, -y),
      walk, stride: elapsed * .16, timber: false, task: "refuge", working: u === 1 && tick < dusk && tick % 680 < 240 };
  });
}
