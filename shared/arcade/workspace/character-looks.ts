import { CONTRACTOR } from "./data";
import { fnv1a } from "../pixel/sim-kit";

export interface Look {
  shirt: string;
  hair: string;
  skin: string;
  /** Read from behind, where seated people are seen: short, long, bald, or a cap. */
  style: HairStyle;
  /** The cap's colour, for style "cap". */
  cap?: string;
}

export type HairStyle = "short" | "long" | "bald" | "cap";

/** One string per look, for model caches and telling looks apart. */
export const lookKey = (l: Look) => `${l.shirt}|${l.hair}|${l.skin}|${l.style}|${l.cap ?? ""}`;

/** Worker Map key: named people stay global; contractors are keyed per desk so unassigned desks never collide. */
export const workerKey = (holder: string, deskIndex: number): string => (holder === CONTRACTOR ? `${CONTRACTOR}#${deskIndex}` : holder);

export const SKINS = ["#f2c9a0", "#d9a57a", "#b97f56", "#8a5a3b", "#5e3d28"];

export const HAIRS = ["#2b2118", "#5a3a22", "#a8743a", "#e0c070", "#c25a3a", "#7a7a86", "#1d2b4a"];

export const SHIRTS = ["#d9483b", "#5b8dd6", "#7cc46a", "#e3a23b", "#c45aa8", "#2ec4b6", "#8f6ad6", "#e07a5f", "#f2f2f2", "#3a4a6a", "#9ad1e8", "#6e8b3d"];

export const STYLES: HairStyle[] = ["short", "short", "long", "long", "bald", "cap"];

// Bright, casual caps; never navy or blue, which with a blue shirt reads as a uniform.
export const CAPS = ["#d9483b", "#e3a23b", "#7cc46a", "#f2f2f2", "#c45aa8"];

/** A cap that isn't the shirt's colour. */
export const capFor = (h: number, shirt: string): string => {
  const i = (h >>> 17) % CAPS.length;
  return CAPS[i] === shirt ? CAPS[(i + 1) % CAPS.length] : CAPS[i];
};

/** A stable look per person (`salt` picks another when two would match). The contractor wears hi-vis and a hard hat. */
export function lookFor(holder: string, salt = 0): Look {
  const h = fnv1a(salt ? `${holder}#${salt}` : holder);
  if (holder === CONTRACTOR) return { shirt: "#f2d43a", hair: "#7a7a86", skin: SKINS[h % SKINS.length], style: "cap", cap: "#f2d43a" };
  const style = STYLES[(h >>> 13) % STYLES.length];
  return {
    shirt: SHIRTS[h % SHIRTS.length],
    hair: HAIRS[(h >>> 4) % HAIRS.length],
    skin: SKINS[(h >>> 9) % SKINS.length],
    style,
    ...(style === "cap" ? { cap: capFor(h, SHIRTS[h % SHIRTS.length]) } : {}),
  };
}

/**
 * A look for everyone in the office, no two alike: people are taken in name
 * order and anyone who would match someone already dressed draws again. Stable
 * while the same people are in the workspace.
 */
export function castLooks(holders: Iterable<string>): Map<string, Look> {
  const out = new Map<string, Look>();
  const seen = new Set<string>();
  // Seen from behind, shirt, hair colour and style are what tell people apart.
  const sig = (l: Look) => `${l.shirt}|${l.style === "cap" ? l.cap : l.hair}|${l.style}`;
  for (const who of [...new Set(holders)].sort()) {
    let look = lookFor(who);
    for (let salt = 1; salt < 64 && seen.has(sig(look)); salt++) look = lookFor(who, salt);
    seen.add(sig(look));
    out.set(who, look);
  }
  return out;
}
