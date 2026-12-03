/**
 * Pass audit for the GPU post pipeline: what each pass costs and what it adds.
 *
 * Cost: with the audit on, the renderer times each pass with its own GPU timer
 * query (scene, bloom, ao-gi, fog, composite, taa, dof) and the readout refreshes
 * live. Contribution: "Measure" pauses the game, then for each pass switches
 * only that pass off (the composite's mute bits), lets the temporal buffers
 * settle and compares the frame against the full one. The figure is the mean
 * change per channel in percent of full scale, and the share of pixels that
 * moved by more than 2/255. Two unmuted captures the same number of frames
 * apart give the noise floor (flames and fireflies still move while paused).
 *
 * Console: window.passAudit() runs Measure and resolves to the rows.
 */
import { gpuPassMs, setGpuAudit } from "@app/components/arcade/pixel/canvas-backend";
import { arcadeFx, setArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { panel } from "./harness";

const PASSES: { label: string; bit: number }[] = [
  { label: "AO", bit: 1 },
  { label: "GI", bit: 2 },
  { label: "SSR", bit: 4 },
  { label: "Bloom", bit: 8 },
  { label: "Fog", bit: 16 },
  { label: "DOF", bit: 32 },
  { label: "Foam", bit: 64 },
];
const TIME_ORDER = ["scene", "depth-pyramid", "bloom", "ao-gi", "fog", "composite", "taa", "dof"];
const SETTLE_FRAMES = 24;

export interface ContributionRow {
  pass: string;
  /** Mean change per channel, percent of full scale. */
  meanPct: number;
  /** Pixels that moved by more than 2/255 in any channel, percent. */
  changedPct: number;
}

const frames = (n: number): Promise<void> =>
  new Promise((resolve) => {
    let left = n;
    const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  });

function grab(canvas: HTMLCanvasElement): Uint8ClampedArray {
  const ctx = canvas.getContext("2d")!;
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

function diff(a: Uint8ClampedArray, b: Uint8ClampedArray): { meanPct: number; changedPct: number } {
  let sum = 0, changed = 0;
  const px = a.length / 4;
  for (let i = 0; i < a.length; i += 4) {
    const dr = Math.abs(a[i] - b[i]), dg = Math.abs(a[i + 1] - b[i + 1]), db = Math.abs(a[i + 2] - b[i + 2]);
    sum += dr + dg + db;
    if (Math.max(dr, dg, db) > 2) changed++;
  }
  return { meanPct: (sum / (px * 3 * 255)) * 100, changedPct: (changed / px) * 100 };
}

const TIME_LABEL: Record<string, string> = {
  scene: "Scene",
  "depth-pyramid": "Depth pyramid",
  bloom: "Bloom",
  "ao-gi": "AO + GI",
  fog: "Fog",
  composite: "Composite",
  taa: "TAA",
  dof: "DOF",
};

/** A small table: a header row, then rows whose last cell is a bar from 0 to 1. */
function table(head: string[], rows: { cells: string[]; bar: number; muted?: boolean }[]): HTMLTableElement {
  const t = document.createElement("table");
  t.className = "audit";
  const tr = (cells: string[], tag: "th" | "td") => {
    const r = document.createElement("tr");
    for (const c of cells) {
      const d = document.createElement(tag);
      d.textContent = c;
      r.append(d);
    }
    return r;
  };
  t.append(tr([...head, ""], "th"));
  for (const row of rows) {
    const r = tr(row.cells, "td");
    if (row.muted) r.className = "muted";
    const m = document.createElement("td");
    m.className = "meter";
    const bar = document.createElement("i");
    bar.style.width = `${Math.round(Math.max(0, Math.min(1, row.bar)) * 100)}%`;
    m.append(bar);
    r.append(m);
    t.append(r);
  }
  return t;
}

/** Mount the Pass audit card in the side panel. */
export function mountPassAudit(parent: HTMLElement, canvas: HTMLCanvasElement): { frame(): void } {
  const win = window as any;
  let on = false;
  const measure = document.createElement("button");
  measure.type = "button";
  measure.textContent = "Measure";
  measure.disabled = true;
  const toggle = panel.chip("On", false, (next) => {
    on = next;
    setGpuAudit(on, 0);
    measure.disabled = !on;
    render();
  });
  const body = document.createElement("div");
  body.className = "stack";
  parent.append(panel.group("Pass audit", [body], [toggle, measure]));

  let contrib: ContributionRow[] | null = null;
  let noise: ContributionRow | null = null;
  let busy = false;
  let tick = 0;

  const note = (text: string): HTMLElement => {
    const n = document.createElement("div");
    n.className = "note";
    n.textContent = text;
    return n;
  };

  function render(): void {
    if (!on) {
      body.replaceChildren(note("GPU time per pass, and how much of the frame each pass changes."));
      return;
    }
    const kids: Node[] = [];
    const ms = gpuPassMs();
    if (!ms || Object.keys(ms).length === 0) kids.push(note("Waiting for GPU timer queries (needs EXT_disjoint_timer_query_webgl2)."));
    else {
      const total = Object.values(ms).reduce((a, b) => a + b, 0);
      const keys = [...TIME_ORDER.filter((k) => k in ms), ...Object.keys(ms).filter((k) => !TIME_ORDER.includes(k))];
      kids.push(table(["GPU", "ms", "share"], [
        ...keys.map((k) => ({ cells: [TIME_LABEL[k] ?? k, ms[k].toFixed(2), `${Math.round((ms[k] / Math.max(1e-6, total)) * 100)}%`], bar: ms[k] / Math.max(1e-6, total) })),
        { cells: ["Total", total.toFixed(2), ""], bar: 0, muted: true },
      ]));
    }
    if (busy) kids.push(note("Measuring: the game is paused for a few seconds…"));
    else if (contrib) {
      const top = Math.max(1e-6, ...contrib.map((r) => r.meanPct));
      const rows = contrib.map((r) => {
        const idle = r.pass === "DOF" && !(ms && "dof" in ms);
        return { cells: [idle ? `${r.pass} (off)` : r.pass, `${r.meanPct.toFixed(2)}%`, `${r.changedPct.toFixed(1)}%`], bar: r.meanPct / top, muted: idle };
      });
      if (noise) rows.push({ cells: ["Noise", `${noise.meanPct.toFixed(2)}%`, `${noise.changedPct.toFixed(1)}%`], bar: noise.meanPct / top, muted: true });
      kids.push(table(["Adds", "Δ", "pixels"], rows));
    } else kids.push(note("Measure switches each pass off in turn and compares the frame."));
    body.replaceChildren(...kids);
  }
  render();

  const run = async (): Promise<ContributionRow[]> => {
    if (busy) return contrib ?? [];
    busy = true;
    measure.disabled = true;
    // The run sets the audit itself; flipping On mid-run would leave a mixed state.
    toggle.disabled = true;
    render();
    const wasPaused = win.paused;
    const grain = arcadeFx().grain;
    win.paused = true;
    if (grain) setArcadeFx({ grain: false });
    try {
      // Each comparison gets a fresh unmuted reference right before it, so
      // slow drift (flames, fireflies) never piles up across the rows.
      const compare = async (bit: number): Promise<{ meanPct: number; changedPct: number }> => {
        setGpuAudit(true, 0);
        await frames(SETTLE_FRAMES);
        const ref = grab(canvas);
        setGpuAudit(true, bit);
        await frames(SETTLE_FRAMES);
        return diff(ref, grab(canvas));
      };
      noise = { pass: "(noise)", ...(await compare(0)) };
      const rows: ContributionRow[] = [];
      for (const p of PASSES) rows.push({ pass: p.label, ...(await compare(p.bit)) });
      contrib = rows;
      return rows;
    } finally {
      setGpuAudit(on, 0);
      if (grain) setArcadeFx({ grain: true });
      win.paused = wasPaused;
      busy = false;
      toggle.disabled = false;
      measure.disabled = !on;
      render();
    }
  };

  measure.onclick = () => void run();
  win.passAudit = async (): Promise<ContributionRow[]> => {
    if (!on) toggle.click();
    return run();
  };

  return {
    frame(): void {
      if (on && ++tick % 30 === 0) render();
    },
  };
}
