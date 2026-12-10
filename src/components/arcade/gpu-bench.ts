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
 * Before timing it draws flat out for a moment, so the GPU leaves its idle
 * clocks. Last, it draws one frame per display refresh at each Crisp level,
 * the way the game runs, and counts the frames that missed a refresh.
 *
 * A pass's cost is the full frame minus the frame with only that pass off
 * (the pass audit's mute bits). The run ends by timing the first setting again,
 * so heat throttling shows as drift between the two.
 */
import { gpuAuditState, gpuHdrTargets, gpuSync, setGpuAudit } from "./pixel/canvas-backend";
import { arcadeFx, setArcadeFx, type CrispLevel, type QualityTier } from "@cairn/shared/arcade/pixel/fx-settings";

export interface BenchConfig {
  crisp: CrispLevel;
  taa: boolean;
  /** Pass audit mute bits: 1 AO, 2 GI, 4 SSR, 8 bloom, 16 fog, 32 DOF, 64 foam. */
  mute: number;
  quality: QualityTier;
  /** Temporal upscaling: the scene at half the Crisp size, rebuilt by TAA. */
  upscale: boolean;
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
export const BENCH_CRISP: readonly CrispLevel[] = [0, 2, 3, 4];
/** Quality tiers are timed at this Crisp level only. */
const QUALITY_CRISP: CrispLevel = 2;

/** Every setting the benchmark times, in run order. The last repeats the first. */
export function benchPlan(): BenchConfig[] {
  const plan: BenchConfig[] = [];
  for (const crisp of BENCH_CRISP) {
    const base = { crisp, taa: true, mute: 0, quality: "high" as QualityTier, upscale: false };
    plan.push({ ...base, label: "full" });
    for (const p of BENCH_PASSES) plan.push({ ...base, taa: !p.taaOff, mute: p.mute, label: p.label });
    plan.push({ ...base, taa: false, mute: ALL_MUTED, label: "scene only" });
    if (crisp >= 2) plan.push({ ...base, upscale: true, label: "upscaled" });
  }
  for (const quality of ["balanced", "low"] as const) plan.push({ crisp: QUALITY_CRISP, taa: true, mute: 0, quality, upscale: false, label: `quality ${quality}` });
  plan.push({ ...plan[0], label: "full (again)" });
  return plan;
}

const WARMUP = 12;
const BATCHES = 5;
/** Long batches: WebKit rounds performance.now() to 1 ms, so 24 frames give about 0.04 ms steps. */
const BATCH_FRAMES = 24;
/** Drawing flat out before timing, so the GPU is at working clocks, not idle ones. */
const RAMP_MS = 800;
/** Frames timed one per display refresh, for the presented frame rate. */
const PRESENT_FRAMES = 90;

export interface PresentedResult {
  crisp: CrispLevel;
  upscale: boolean;
  /** Frames per second over the run, one draw per display refresh. */
  fps: number;
  /** Frames that took more than 1.5 display refreshes. */
  slow: number;
  frames: number;
  /** The shortest gap between frames, ms: one display refresh. */
  refreshMs: number;
}

export interface BenchRun {
  rows: BenchResult[];
  presented: PresentedResult[];
  /** The smallest step performance.now() takes here, ms. */
  timerStepMs: number;
  /** Whether TAA and lighting history is half-float (else 8-bit); null when unknown. */
  hdr: boolean | null;
}

const nextFrame = (): Promise<number> => new Promise((resolve) => requestAnimationFrame(resolve));

function timerStep(): number {
  let step = Infinity;
  let prev = performance.now();
  for (let i = 0; i < 20000 && step > 0.001; i++) {
    const t = performance.now();
    if (t > prev) step = Math.min(step, t - prev);
    prev = t;
  }
  return Number.isFinite(step) ? step : 0;
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
};

/** The settings the presented run times, one draw per display refresh. */
const PRESENTED: readonly { crisp: CrispLevel; upscale: boolean }[] = [
  ...BENCH_CRISP.map((crisp) => ({ crisp, upscale: false })),
  { crisp: 2, upscale: true },
  { crisp: 4, upscale: true },
];

function apply(c: BenchConfig): void {
  setArcadeFx({ crisp: c.crisp, taa: c.taa, quality: c.quality, upscale: c.upscale });
  // Mute bits only apply with the audit on, so every setting runs with it on.
  setGpuAudit(true, c.mute);
}

/**
 * Time every setting in `benchPlan`, then the presented frame rate at each
 * Crisp level. Puts the effects and the pass audit back afterwards.
 */
export async function runGpuBench(host: BenchHost): Promise<BenchRun> {
  const plan = benchPlan();
  const steps = plan.length + PRESENTED.length;
  const saved = arcadeFx();
  const audit = gpuAuditState();
  const rows: BenchResult[] = [];
  const presented: PresentedResult[] = [];
  const timerStepMs = timerStep();
  try {
    apply(plan[0]);
    host.draw();
    if (!gpuSync()) throw new Error("no 3D context: the benchmark needs the GPU renderer");
    for (const until = performance.now() + RAMP_MS; performance.now() < until; await nextFrame()) {
      for (let f = 0; f < 4; f++) host.draw();
      gpuSync();
    }
    for (let i = 0; i < plan.length; i++) {
      const c = plan[i];
      host.progress?.(i, steps);
      apply(c);
      // Settle new target sizes and temporal history before timing.
      for (let f = 0; f < WARMUP; f++) host.draw();
      gpuSync();
      await nextFrame();
      const frame: number[] = [], submit: number[] = [];
      for (let b = 0; b < BATCHES; b++) {
        const t0 = performance.now();
        for (let f = 0; f < BATCH_FRAMES; f++) host.draw();
        const t1 = performance.now();
        gpuSync();
        frame.push((performance.now() - t0) / BATCH_FRAMES);
        submit.push((t1 - t0) / BATCH_FRAMES);
        // Let the page breathe between batches, so the system never sees a stuck page.
        await nextFrame();
      }
      rows.push({ ...c, ms: median(frame), submitMs: median(submit) });
    }
    // Presented: one draw per refresh, the way the game runs, display and compositing included.
    for (let i = 0; i < PRESENTED.length; i++) {
      const { crisp, upscale } = PRESENTED[i];
      host.progress?.(plan.length + i, steps);
      apply({ crisp, taa: true, mute: 0, quality: "high", upscale, label: "full" });
      for (let f = 0; f < 10; f++) {
        await nextFrame();
        host.draw();
      }
      const gaps: number[] = [];
      let prev = await nextFrame();
      for (let f = 0; f < PRESENT_FRAMES; f++) {
        host.draw();
        const now = await nextFrame();
        gaps.push(now - prev);
        prev = now;
      }
      const refresh = Math.min(...gaps.filter((g) => g > 2));
      const total = gaps.reduce((a, b) => a + b, 0);
      presented.push({ crisp, upscale, fps: (gaps.length * 1000) / total, slow: gaps.filter((g) => g > refresh * 1.5).length, frames: gaps.length, refreshMs: refresh });
    }
    host.progress?.(steps, steps);
    return { rows, presented, timerStepMs, hdr: gpuHdrTargets() };
  } finally {
    setArcadeFx({ crisp: saved.crisp, taa: saved.taa, quality: saved.quality, upscale: saved.upscale });
    setGpuAudit(audit.on, audit.mute);
  }
}

const crispName = (k: CrispLevel): string => (k === 0 ? "off" : `${k}x`);
const f2 = (n: number | undefined): string => (n === undefined ? "-" : n.toFixed(2));
const pad = (s: string, n: number): string => s.padEnd(n);
const padL = (s: string, n: number): string => s.padStart(n);

/** The results as plain text: frame cost per Crisp level, then what each pass costs. */
export function benchText(run: BenchRun, header: readonly string[]): string {
  const results = run.rows;
  const find = (crisp: CrispLevel, label: string) => results.find((r) => r.crisp === crisp && r.label === label);
  const hdr = run.hdr === null ? "unknown" : run.hdr ? "half-float" : "8-bit (small temporal blends round away)";
  const lines = [...header, `history targets: ${hdr}`, ""];
  lines.push(`Frame cost, ms (GPU finished; median of ${BATCHES} batches of ${BATCH_FRAMES} frames; timer step ${run.timerStepMs.toFixed(3)} ms)`);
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
  const ups = BENCH_CRISP.filter((k) => find(k, "upscaled"));
  if (ups.length) {
    lines.push("", "Temporal upscale (scene at half the Crisp size per side, TAA rebuilds it)");
    lines.push(`${pad("crisp", 7)}${padL("full", 7)}${padL("upscaled", 10)}${padL("saved", 7)}`);
    for (const k of ups) {
      const full = find(k, "full")!, up = find(k, "upscaled")!;
      lines.push(`${pad(crispName(k), 7)}${padL(f2(full.ms), 7)}${padL(f2(up.ms), 10)}${padL(f2(full.ms - up.ms), 7)}`);
    }
  }
  const q = [find(QUALITY_CRISP, "full"), find(QUALITY_CRISP, "quality balanced"), find(QUALITY_CRISP, "quality low")];
  if (q.every(Boolean)) lines.push("", `Quality at ${crispName(QUALITY_CRISP)}: high ${f2(q[0]!.ms)}, balanced ${f2(q[1]!.ms)}, low ${f2(q[2]!.ms)}`);
  const again = results.find((r) => r.label === "full (again)");
  const first = results[0];
  if (again && first) lines.push(`Drift (first setting timed again at the end): ${f2(first.ms)} -> ${f2(again.ms)}`);
  if (run.presented.length) {
    const hz = Math.round(1000 / Math.min(...run.presented.map((p) => p.refreshMs)));
    lines.push("", `Presented (one draw per display refresh, ${hz} Hz here, full settings)`);
    for (const p of run.presented) lines.push(`${pad(crispName(p.crisp) + (p.upscale ? " up" : ""), 7)}${padL(p.fps.toFixed(1), 7)} fps${padL(String(p.slow), 5)} slow of ${p.frames}`);
  }
  return lines.join("\n");
}
