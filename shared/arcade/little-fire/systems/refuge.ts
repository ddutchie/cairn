import type { NpcRole } from "../models";

export const HOUSEHOLDS = [
  { name: "Astrid", role: "keeper", accent: "#edbb67" },
  { name: "Einar", role: "smith", accent: "#ef8d54" },
  { name: "Tor", role: "wayfarer", accent: "#b6cb88" },
  { name: "Liv", role: "mystic", accent: "#e3a9e6" },
  { name: "Signe", role: "peddler", accent: "#68c8cc" },
  { name: "Leif", role: "wayfarer", accent: "#f0b86f" },
  { name: "Ida", role: "keeper", accent: "#96b7e6" },
] as const satisfies readonly { name: string; role: NpcRole; accent: string }[];

// Bedrolls are scenery. Keep the central hearth and the approach to the tent open.
export const BEDS = [{ x: -47, y: 34 }, { x: 21, y: 55 }, { x: 48, y: 32 }];
export const TRAVEL = 480;
export function outsideBeds(p: { x: number; y: number }) {
  return BEDS.every(b => Math.hypot(b.x - p.x, b.y - p.y) > 14);
}
