/**
 * GPU benchmark for the 3D arcade: what a frame costs at each Crisp level, and
 * what each post pass adds to it. Built for phones, where WebKit has no GPU
 * timer queries.
 *
 * The game is held still while it runs. For each setting it draws a batch of
 * frames back to back, then reads one pixel, which waits for the GPU to finish.
 * Batch time over frame count is the cost of a frame, free of the display's
 * 60/120 Hz cap. "Submit" is the CPU time inside the draws. When it is close
 * to the frame time, the CPU is the limit, not the GPU.
 *
 * A pass's cost is the full frame minus the frame with only that pass off
 * (the pass audit's mute bits). The run ends by timing the first setting again,
 * so heat throttling shows as drift between the two.
 */
import { gpuAuditState, gpuSync, setGpuAudit } from "./pixel/canvas-backend";
import { arcadeFx, setArcadeFx, type CrispLevel, type QualityTier } from "@cairn/shared/arcade/pixel/fx-settings";

export interface BenchConfig {
  crisp: CrispLevel;
  taa: boolean;
  /** Pass audit mute bits: 1 AO, 2 GI, 4 SSR, 8 bloom, 16 fog, 32 DOF, 64 foam. */
  mute: number;
  quality: QualityTier;
  /** What is switched off, or a name for the setting ("full", "scene only"). */
  label: string;
}

export interface BenchResult extends BenchConfig {
  /** Milliseconds per frame, GPU finished. */
  ms: number;
  /** CPU milliseconds per frame spent inside the draw calls. */
  submitMs: number;
}

export interface BenchHost {
  /** Draw one whole frame without stepping the game. */
  draw(): void;
  progress?(done: number, total: number): void;
}

/** Passes switched off one at a time; TAA is a setting, the rest are mute bits. */
export const BENCH_PASSES: readonly { label: string; mute: number; taaOff?: boolean }[] = [
  { label: "TAA", mute: 0, taaOff: true },
  { label: "AO", mute: 1 },
  { label: "GI", mute: 2 },
  { label: "SSR", mute: 4 },
  { label: "Bloom", mute: 8 },
  { label: "Fog", mute: 16 },
  { label: "DOF", mute: 32 },
  { label: "Foam", mute: 64 },
];
const ALL_MUTED = 127;
export const BENCH_CRISP: readonly CrispLevel[] = [0, 2, 4];
/** Quality tiers are timed at this Crisp level only. */
const QUALITY_CRISP: CrispLevel = 2;

/** Every setting the benchmark times, in run order. The last repeats the first. */
export function benchPlan(): BenchConfig[] {
  const plan: BenchConfig[] = [];
  for (const crisp of BENCH_CRISP) {
    const base = { crisp, taa: true, mute: 0, quality: "high" as QualityTier };
    plan.push({ ...base, label: "full" });
    for (const p of BENCH_PASSES) plan.push({ ...base, taa: !p.taaOff, mute: p.mute, label: p.label });
    plan.push({ ...base, taa: false, mute: ALL_MUTED, label: "scene only" });
  }
  for (const quality of ["balanced", "low"] as const) plan.push({ crisp: QUALITY_CRISP, taa: true, mute: 0, quality, label: `quality ${quality}` });
  plan.push({ ...plan[0], label: "full (again)" });
  return plan;
}

const WARMUP = 6;
const BATCHES = 3;
const BATCH_FRAMES = 8;

const nextFrame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));

/** Time every setting in `benchPlan`. Puts the effects and the pass audit back afterwards. */
export async function runGpuBench(host: BenchHost): Promise<BenchResult[]> {
  const plan = benchPlan();
  const saved = arcadeFx();
  const audit = gpuAuditState();
  const results: BenchResult[] = [];
  try {
    for (let i = 0; i < plan.length; i++) {
      const c = plan[i];
      host.progress?.(i, plan.length);
      setArcadeFx({ crisp: c.crisp, taa: c.taa, quality: c.quality });
      // Mute bits only apply with the audit on, so every setting runs with it on.
      setGpuAudit(true, c.mute);
      // Settle new target sizes and temporal history before timing.
      for (let f = 0; f < WARMUP; f++) host.draw();
      if (!gpuSync()) throw new Error("no 3D context: the benchmark needs the GPU renderer");
      await nextFrame();
      let best = Infinity, bestSubmit = 0;
      for (let b = 0; b < BATCHES; b++) {
        let submit = 0;
        const t0 = performance.now();
        for (let f = 0; f < BATCH_FRAMES; f++) {
          const s = performance.now();
          host.draw();
          submit += performance.now() - s;
        }
        gpuSync();
        const ms = (performance.now() - t0) / BATCH_FRAMES;
        if (ms < best) {
          best = ms;
          bestSubmit = submit / BATCH_FRAMES;
        }
        // Let the page breathe between batches, so the system never sees a stuck page.
        await nextFrame();
      }
      results.push({ ...c, ms: best, submitMs: bestSubmit });
    }
    host.progress?.(plan.length, plan.length);
    return results;
  } finally {
    setArcadeFx({ crisp: saved.crisp, taa: saved.taa, quality: saved.quality });
    setGpuAudit(audit.on, audit.mute);
  }
}

const crispName = (k: CrispLevel): string => (k === 0 ? "off" : `${k}x`);
const f2 = (n: number | undefined): string => (n === undefined ? "-" : n.toFixed(2));
const pad = (s: string, n: number): string => s.padEnd(n);
const padL = (s: string, n: number): string => s.padStart(n);

/** The results as plain text: frame cost per Crisp level, then what each pass costs. */
export function benchText(results: readonly BenchResult[], header: readonly string[]): string {
  const find = (crisp: CrispLevel, label: string) => results.find((r) => r.crisp === crisp && r.label === label);
  const lines = [...header, ""];
  lines.push("Frame cost, ms (GPU finished; best of 3 batches of 8 frames)");
  lines.push(`${pad("crisp", 7)}${padL("full", 7)}${padL("fps", 6)}${padL("submit", 8)}${padL("scene", 7)}`);
  for (const k of BENCH_CRISP) {
    const full = find(k, "full");
    if (!full) continue;
    lines.push(`${pad(crispName(k), 7)}${padL(f2(full.ms), 7)}${padL(String(Math.round(1000 / full.ms)), 6)}${padL(f2(full.submitMs), 8)}${padL(f2(find(k, "scene only")?.ms), 7)}`);
  }
  lines.push("", "Pass cost, ms (full frame minus the frame with that pass off)");
  lines.push(pad("pass", 7) + BENCH_CRISP.map((k) => padL(crispName(k), 7)).join(""));
  for (const p of [...BENCH_PASSES.map((x) => x.label), "scene only"]) {
    const name = p === "scene only" ? "post" : p;
    const cells = BENCH_CRISP.map((k) => {
      const full = find(k, "full"), off = find(k, p);
      return padL(full && off ? f2(full.ms - off.ms) : "-", 7);
    });
    lines.push(pad(name, 7) + cells.join(""));
  }
  lines.push("(post = all passes and TAA together)");
  const q = [find(QUALITY_CRISP, "full"), find(QUALITY_CRISP, "quality balanced"), find(QUALITY_CRISP, "quality low")];
  if (q.every(Boolean)) lines.push("", `Quality at ${crispName(QUALITY_CRISP)}: high ${f2(q[0]!.ms)}, balanced ${f2(q[1]!.ms)}, low ${f2(q[2]!.ms)}`);
  const again = results.find((r) => r.label === "full (again)");
  const first = results[0];
  if (again && first) lines.push(`Drift (first setting timed again at the end): ${f2(first.ms)} -> ${f2(again.ms)}`);
  return lines.join("\n");
}
