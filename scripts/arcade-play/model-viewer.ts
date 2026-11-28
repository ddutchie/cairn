/**
 * Model viewer harness (?g=models): turntable inspection of the shared voxel +
 * low-poly model catalogue with no desktop or mobile shell around it.
 *
 * URL: ?g=models&w=<width>&h=<height>&k=<zoom>
 * Controls: drag to orbit, wheel to zoom, Left/Right (or A/D) to switch models,
 * Space to pause the spin. Console: window.sim, window.ren.
 * See docs/arcade-play.md.
 */
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { getFlora } from "@cairn/shared/arcade/pixel/flora";
import { meshFromModel, ensureFB, makeCam3D, type Framebuffer3D, type Mesh3D } from "@cairn/shared/arcade/pixel/raster3d";
import type { Model } from "@cairn/shared/arcade/pixel/models";
import { PixelPainter, type PixelBackend } from "@cairn/shared/arcade/pixel/painter";
import {
  buildBridgeMesh,
  buildFirePitMesh,
  buildTentMesh,
  foeModel,
  getForestMeshes,
  getMountainRanges,
  heroModel,
  LOG_MODEL,
  npcModel,
  penguinModel,
  type FoeKind,
  type HeroClass,
  type NpcRole,
} from "@cairn/shared/arcade/little-fire/models";
import { attachWindowTools, bindCanvasInput, mountToolbar } from "./harness";

interface CatalogueEntry {
  group: string;
  name: string;
  mesh: Mesh3D;
}

/** Every inspectable model, grouped: heroes, NPCs, foes & critters, then set dressing. */
function buildCatalogue(): CatalogueEntry[] {
  const out: CatalogueEntry[] = [];
  const vox = (group: string, name: string, m: Model, sc: number): void => {
    out.push({ group, name, mesh: meshFromModel(m, sc, sc, true) });
  };
  (["range", "magic", "melee"] as HeroClass[]).forEach((cls) => {
    for (const p of [0, 1, 2] as const) vox("HERO", `${cls.toUpperCase()} · POSE ${p}`, heroModel(cls, p), 1.35);
  });
  const npcAccents: Record<NpcRole, string> = {
    smith: "#ff9e44",
    wayfarer: "#a8e05f",
    keeper: "#ffb347",
    mystic: "#2ee6c8",
    peddler: "#c98bff",
  };
  (Object.keys(npcAccents) as NpcRole[]).forEach((role) => vox("NPC", role.toUpperCase(), npcModel(role, npcAccents[role]), 1.35));
  const foeScale: Record<FoeKind, number> = { imp: 1.25, stalker: 1.35, brute: 1.55, titan: 1.85, bat: 1.3 };
  (Object.keys(foeScale) as FoeKind[]).forEach((kind) => vox("FOE", kind.toUpperCase(), foeModel(kind), foeScale[kind]));
  vox("CRITTER", "PENGUIN", penguinModel(), 1.1);
  vox("PROP", "FIREWOOD LOG", LOG_MODEL, 1);
  out.push({ group: "PROP", name: "FIRE PIT · LIT", mesh: buildFirePitMesh(true) });
  out.push({ group: "PROP", name: "FIRE PIT · COLD", mesh: buildFirePitMesh(false) });
  out.push({ group: "PROP", name: "TENT", mesh: buildTentMesh() });
  out.push({ group: "PROP", name: "BRIDGE", mesh: buildBridgeMesh() });
  const forest = getForestMeshes();
  forest.oakTrees.forEach((mesh, i) => out.push({ group: "TREE", name: `OAK ${i}`, mesh }));
  forest.birchTrees.forEach((mesh, i) => out.push({ group: "TREE", name: `BIRCH ${i}`, mesh }));
  out.push({ group: "TREE", name: "STUMP", mesh: forest.stump });
  out.push({ group: "TREE", name: "SAPLING", mesh: forest.sapling });
  const flora = getFlora();
  flora.pine.forEach((mesh, i) => out.push({ group: "TREE", name: `PINE ${i}`, mesh }));
  flora.broadleaf.forEach((mesh, i) => out.push({ group: "TREE", name: `BROADLEAF ${i}`, mesh }));
  flora.willow.forEach((mesh, i) => out.push({ group: "TREE", name: `WILLOW ${i}`, mesh }));
  flora.charred.forEach((mesh, i) => out.push({ group: "TREE", name: `CHARRED ${i}`, mesh }));
  out.push({ group: "ROCK", name: "CAVERN ARCH", mesh: forest.cavernArch });
  out.push({ group: "ROCK", name: "CRYSTALS", mesh: forest.crystalCluster });
  out.push({ group: "ROCK", name: "AMBER CRAG", mesh: forest.amberCrag });
  out.push({ group: "ROCK", name: "RUIN PILLAR", mesh: forest.ruinPillar });
  out.push({ group: "ROCK", name: "RUNESTONE", mesh: forest.runestone });
  forest.rocks.forEach((mesh, i) => out.push({ group: "ROCK", name: `BOULDER ${i}`, mesh }));
  forest.flowers.forEach((mesh, i) => out.push({ group: "FLORA", name: `FLOWERS ${i}`, mesh }));
  getMountainRanges().forEach((mesh, i) => out.push({ group: "RANGE", name: `ALPINE RANGE ${i}`, mesh }));
  return out;
}

class ViewerSim {
  state = "play";
  t = 0;
  W: number;
  H: number;
  index = 0;
  yaw = 0.7;
  pitch = 0.38;
  zoomK = 1;
  auto = true;
  private drag: { x: number; y: number } | null = null;
  readonly count: number;

  constructor(w: number, h: number, count: number) {
    this.W = w;
    this.H = h;
    this.count = count;
  }

  step(): void {
    this.t++;
    if (this.auto) this.yaw += 0.008;
  }

  down(x: number, y: number): void {
    this.drag = { x, y };
  }

  move(x: number, y: number, dx: number, dy: number): void {
    if (!this.drag) return;
    this.yaw += dx * 0.01;
    this.pitch = Math.min(1.25, Math.max(0.06, this.pitch + dy * 0.005));
    void x;
    void y;
  }

  up(): void {
    this.drag = null;
  }

  cancel(): void {
    this.drag = null;
  }

  zoomBy(f: number): void {
    this.zoomK = Math.min(4, Math.max(0.35, this.zoomK * f));
  }

  setKey(code: string, isDown: boolean): boolean {
    if (!isDown) return false;
    if (code === "ArrowRight" || code === "KeyD") {
      this.index = (this.index + 1) % this.count;
      return true;
    }
    if (code === "ArrowLeft" || code === "KeyA") {
      this.index = (this.index + this.count - 1) % this.count;
      return true;
    }
    if (code === "Space") {
      this.auto = !this.auto;
      return true;
    }
    if (code === "Equal" || code === "KeyW") {
      this.zoomBy(1 / 1.15);
      return true;
    }
    if (code === "Minus" || code === "KeyS") {
      this.zoomBy(1.15);
      return true;
    }
    return false;
  }
}

class ViewerRenderer extends PixelPainter<HTMLCanvasElement, void> {
  private readonly sim: ViewerSim;
  private readonly catalogue: CatalogueEntry[];
  private fb: Framebuffer3D;

  constructor(backend: PixelBackend<HTMLCanvasElement, void>, sim: ViewerSim, catalogue: CatalogueEntry[], w: number, h: number) {
    super(backend, w, h);
    this.sim = sim;
    this.catalogue = catalogue;
    this.fb = ensureFB(null, w, h);
  }

  override resize(width: number, height: number): void {
    super.resize(width, height);
    this.fb = ensureFB(this.fb, width, height);
  }

  draw(): unknown {
    const s = this.sim;
    const fb = this.fb;
    const entry = this.catalogue[s.index % this.catalogue.length];
    const mesh = entry.mesh;
    const target = { x: 0, y: 0, z: mesh.cz };
    const dist = Math.max(60, mesh.rad * 3.4 * s.zoomK);
    const cp = Math.cos(s.pitch), sp = Math.sin(s.pitch);
    const eye = { x: Math.cos(s.yaw) * dist * cp, y: Math.sin(s.yaw) * dist * cp, z: mesh.cz + dist * sp };
    // Frame the budgeted framebuffer (ensureFB may shrink it below canvas
    // size); blitFB then stretches it to the full canvas, keeping center.
    const cam = makeCam3D(eye, target, fb.w, fb.h, 42, 4, Math.max(2000, dist * 6));
    fb.fogStart = 1e9;
    fb.fogEnd = 2e9;
    fb.setLights({
      ambientR: 0.62,
      ambientG: 0.62,
      ambientB: 0.66,
      sunDirX: 0.45,
      sunDirY: 0.35,
      sunDirZ: 0.82,
      sunR: 1.05,
      sunG: 1.0,
      sunB: 0.95,
      points: [],
    });
    fb.clearSky(10, 14, 24, 30, 40, 58, 0.4);
    fb.drawMesh(cam, mesh, 0, 0, 0, 0, 1, 1);
    fb.setLights(null);
    this.blitFB(fb);

    this.text(`${entry.group} · ${entry.name}`, 4, 2, "#fff2a0");
    this.text(`${s.index + 1}/${this.catalogue.length} · ${mesh.tris.length} TRIS · R${Math.round(mesh.rad)}`, 4, 11, "#8b98bc");
    this.text("DRAG ORBIT · WHEEL ZOOM · ←/→ MODEL · SPACE SPIN", 4, this.H - 8, "#5b6b82");
    return this.snapshot();
  }
}

const q = new URLSearchParams(location.search);
const opts = { w: q.get("w") ?? "320", h: q.get("h") ?? "320", k: q.get("k") ?? "2", touch: false, duo: false, prof: false };
let W = +opts.w, H = +opts.h, K = +opts.k;
const canvas = document.getElementById("c") as HTMLCanvasElement;
canvas.width = W;
canvas.height = H;
canvas.style.width = `${W * K}px`;
canvas.style.height = `${H * K}px`;
const catalogue = buildCatalogue();
const sim = new ViewerSim(W, H, catalogue.length);
const ren = new ViewerRenderer(createCanvasBackend(canvas, { gpu3D: false }), sim, catalogue, W, H);

const applyCanvasCss = (): void => {
  canvas.style.width = `${W * K}px`;
  canvas.style.height = `${H * K}px`;
};

const home = document.getElementById("home") as HTMLAnchorElement;
const optsEl = document.getElementById("opts")!;
const ms = document.getElementById("ms")!;
const syncStatus = (): void => {
  ms.textContent = `models ${W}x${H} · ${catalogue.length} entries`;
};
mountToolbar(
  optsEl,
  opts,
  () => {
    W = +opts.w;
    H = +opts.h;
    K = +opts.k;
    applyCanvasCss();
    sim.W = W;
    sim.H = H;
    ren.resize(W, H);
    syncStatus();
  },
  () => {},
);
home.hidden = false;

attachWindowTools(() => sim, () => ren);
const win = window as unknown as { models: () => string[] };
win.models = () => catalogue.map((e) => `${e.group} · ${e.name}`);

canvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  sim.zoomBy(e.deltaY > 0 ? 1.12 : 1 / 1.12);
}, { passive: false });

bindCanvasInput(canvas, {
  getSize: () => ({ W, H }),
  isTouch: () => false,
  down: (x, y) => sim.down(x, y),
  move: (x, y, dx, dy) => sim.move(x, y, dx, dy),
  up: () => sim.up(),
  cancel: () => sim.cancel(),
  setKey: (code, down) => sim.setKey(code, down),
});

syncStatus();
const tick = (): void => {
  if (!(win as unknown as { paused?: boolean }).paused) sim.step();
  ren.draw();
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
