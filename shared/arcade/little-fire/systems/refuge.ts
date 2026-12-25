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

/** The hero's tent, beside the hearth at (0, 0). */
export const TENT = { x: -36, y: -30, yaw: 0.65 } as const;
/** How far from the hearth a walker at this angle must keep, to pass outside the tent. */
export function tentBerth(angle: number): number {
  const off = angle - Math.atan2(TENT.y, TENT.x), turn = Math.atan2(Math.sin(off), Math.cos(off));
  // Eases in from a sixth of a circle either side, so the path bends rather than jumps.
  return Math.abs(turn) >= Math.PI / 3 ? 0 : 47 + 30 * Math.cos(turn * 1.5) ** 2;
}

// Bedrolls are scenery. Keep the central hearth and the approach to the tent open.
export const BEDS = [{ x: -47, y: 34 }, { x: 21, y: 55 }, { x: 48, y: 32 }];
export const TRAVEL = 480;
export function outsideBeds(p: { x: number; y: number }) {
  return BEDS.every(b => Math.hypot(b.x - p.x, b.y - p.y) > 14);
}
