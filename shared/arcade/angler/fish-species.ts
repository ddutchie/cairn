import type { Priority } from "../../types/domain";
import { type ArcadeProject } from "../pixel/arcade-data";
import { fnv1a } from "../pixel/sim-kit";
import { mulberry32 } from "../pixel/terrain";

export type Species = "minnow" | "perch" | "bass" | "pike" | "angel" | "puffer" | "koi";

export interface SpeciesDef {
  name: string;
  /** Body length in pixels at size 1. */
  len: number;
  /** Body height (side view) as a share of its length. */
  ratio: number;
  /** Body width (seen from above) as a share of its length. */
  girth: number;
  kg: number;
  /** How hard it pulls the line (tension). */
  pull: number;
  /** Frames of a perfect lean it takes to tire it. */
  stamina: number;
  /** Swim speed in the tank and on the line. */
  speed: number;
  pts: number;
}

export const SPECIES: Record<Species, SpeciesDef> = {
  minnow: { name: "MINNOW", len: 9, ratio: 0.34, girth: 0.3, kg: 0.2, pull: 0.6, stamina: 220, speed: 0.55, pts: 50 },
  perch: { name: "PERCH", len: 12, ratio: 0.44, girth: 0.34, kg: 0.6, pull: 0.8, stamina: 320, speed: 0.48, pts: 120 },
  bass: { name: "BASS", len: 15, ratio: 0.42, girth: 0.34, kg: 1.8, pull: 1, stamina: 360, speed: 0.44, pts: 250 },
  pike: { name: "PIKE", len: 21, ratio: 0.24, girth: 0.22, kg: 4, pull: 1.25, stamina: 420, speed: 0.6, pts: 450 },
  angel: { name: "ANGELFISH", len: 10, ratio: 0.9, girth: 0.26, kg: 0.3, pull: 0.7, stamina: 280, speed: 0.36, pts: 180 },
  puffer: { name: "PUFFER", len: 11, ratio: 0.78, girth: 0.66, kg: 0.8, pull: 0.9, stamina: 360, speed: 0.3, pts: 260 },
  koi: { name: "KOI", len: 18, ratio: 0.38, girth: 0.36, kg: 3, pull: 1.1, stamina: 380, speed: 0.4, pts: 400 },
};

export const TASK_SPECIES: Record<Priority, Species> = { low: "minnow", medium: "perch", high: "bass", urgent: "pike" };

/** Short notes are angelfish, longer ones puffers, the long reads koi. */
export const noteSpecies = (words: number): Species => (words < 400 ? "angel" : words < 1200 ? "puffer" : "koi");

/** A fish: one task or note. Also what the tank saves. */
export interface FishSpec {
  id: string;
  kind: "task" | "note";
  title: string;
  project: string;
  projectId?: string;
  accent: string;
  species: Species;
  priority?: Priority;
  overdue: boolean;
  kg: number;
  /** Body length in pixels. */
  size: number;
  pts: number;
  seed: number;
}

export const MAX_FISH_SIZE = Math.ceil(Math.max(...Object.values(SPECIES).map((s) => s.len)) * 1.2) + 1;

/** A saved fish the sim and renderer can draw: an own species, a whole-pixel size in range, real numbers. */
export function validFish(f: unknown): f is FishSpec {
  if (!f || typeof f !== "object") return false;
  const x = f as Partial<FishSpec>;
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  return (
    typeof x.id === "string" &&
    (x.kind === "task" || x.kind === "note") &&
    typeof x.title === "string" &&
    typeof x.project === "string" &&
    typeof x.accent === "string" && /^#[0-9a-f]{6}$/i.test(x.accent) &&
    typeof x.species === "string" && Object.prototype.hasOwnProperty.call(SPECIES, x.species) &&
    Number.isInteger(x.size) && (x.size as number) >= 4 && (x.size as number) <= MAX_FISH_SIZE &&
    num(x.kg) && num(x.pts) && num(x.seed) &&
    typeof x.overdue === "boolean"
  );
}

/** Every task and note in play, as fish. */
export function fishFromProjects(projects: ArcadeProject[]): FishSpec[] {
  const out: FishSpec[] = [];
  for (const p of projects) {
    for (const t of p.tasks) {
      const id = t.id ?? `${p.id}:${t.title}`;
      out.push(makeFish(id, "task", t.title, p, TASK_SPECIES[t.priority], t.overdue, t.priority));
    }
    for (const n of p.notes) out.push(makeFish(n.id, "note", n.title, p, noteSpecies(n.words), false));
  }
  return out;
}

export function makeFish(id: string, kind: FishSpec["kind"], title: string, p: ArcadeProject, species: Species, overdue: boolean, priority?: Priority): FishSpec {
  const seed = fnv1a(id);
  const r = mulberry32(seed);
  const def = SPECIES[species];
  const g = r();
  const scale = 0.85 + g * 0.35;
  const kg = Math.round(def.kg * (0.7 + g * 0.7) * 10) / 10 || 0.1;
  return {
    id,
    kind,
    title,
    project: p.name,
    projectId: p.id,
    accent: p.accent,
    species,
    priority,
    overdue,
    kg,
    size: Math.round(def.len * scale),
    pts: Math.round((def.pts * (0.8 + g * 0.4) * (overdue ? 1.5 : 1)) / 5) * 5,
    seed,
  };
}
