/**
 * Shared model-viewer scene: catalogue, turntable sim and renderer with no
 * DOM at module scope, so both the harness page (`model-viewer.ts`, canvas
 * backend) and the headless contact-sheet script (`sheet.ts`, memory backend)
 * drive the exact same code path. Any framing/lighting change here shows up
 * in both — the sheet can never drift from the viewer again.
 */
import { ensureFB, makeCam3D, type Framebuffer3D } from "../pixel/raster3d";
import { PixelPainter, type PixelBackend } from "../pixel/painter";
import type { CatalogueEntry } from "./catalogue";

export class ViewerSim {
  state = "play";
  t = 0;
  W: number;
  H: number;
  index = 0;
  yaw = 0.7;
  pitch = 0.38;
  zoomK = 1;
  auto = true;
  playing = true;
  /** The move held on a loop (an index into the preview's moves), or null to play them all. */
  hold: number | null = null;
  /** How many moves the current preview names (set by the renderer each frame). */
  moveCount = 0;
  private drag: { x: number; y: number } | null = null;
  readonly count: number;
  catalogue: CatalogueEntry[] = [];
  menu: "game" | "model" | null = null;
  page = 0;
  private pressed: { x: number; y: number } | null = null;

  get games(): string[] { return [...new Set(this.catalogue.map((entry) => entry.game))]; }
  get game(): string { return this.catalogue[this.index]?.game ?? ""; }
  get choices(): { label: string; index: number }[] {
    return this.menu === "game"
      ? this.games.map((game) => ({ label: game, index: this.catalogue.findIndex((entry) => entry.game === game) }))
      : this.catalogue.flatMap((entry, index) => entry.game === this.game ? [{ label: entry.group === entry.name ? entry.name : `${entry.group} ${entry.name}`, index }] : []);
  }
  get pageSize(): number { return Math.max(1, Math.floor((this.H - 80) / 20)); }


  constructor(w: number, h: number, count: number) {
    this.W = w;
    this.H = h;
    this.count = count;
  }

  step(): void {
    if (this.playing) this.t++;
    if (this.auto) this.yaw += 0.008;
  }

  down(x: number, y: number): void {
    this.pressed = { x, y };
    if (y >= 28 && y < this.H - 28 && !this.menu) this.drag = { x, y };
  }

  move(x: number, y: number, dx: number, dy: number): void {
    if (!this.drag) return;
    this.yaw += dx * 0.01;
    this.pitch = Math.min(1.25, Math.max(0.06, this.pitch + dy * 0.005));
    void x;
    void y;
  }

  up(): void {
    const p = this.pressed;
    this.pressed = null;
    this.drag = null;
    if (!p) return;
    if (p.y < 26) {
      this.menu = this.menu === (p.x < this.W / 2 ? "game" : "model") ? null : (p.x < this.W / 2 ? "game" : "model");
      this.page = 0;
    } else if (!this.menu && this.moveCount > 0 && p.y >= this.H - 46 && p.y < this.H - 28) {
      this.cycleHold(1);
    } else if (!this.menu && p.y >= this.H - 28) {
      if (p.x < this.W / 3) this.auto = !this.auto;
      else if (p.x < this.W * 2 / 3) this.playing = !this.playing;
      else if (p.x < this.W * 5 / 6) this.zoomBy(1.2);
      else this.zoomBy(1 / 1.2);
    } else if (this.menu) {
      const choices = this.choices;
      if (p.y >= this.H - 34) {
        const maxPage = Math.max(0, Math.ceil(choices.length / this.pageSize) - 1);
        this.page = Math.max(0, Math.min(maxPage, this.page + (p.x < this.W / 2 ? -1 : 1)));
      } else {
        const row = Math.floor((p.y - 32) / 20);
        const choice = choices[this.page * this.pageSize + row];
        if (row >= 0 && row < this.pageSize && choice) { this.index = choice.index; this.menu = null; }
      }
    }
  }

  cancel(): void {
    this.drag = null;
    this.pressed = null;
  }

  /** Step the held move: all → first → … → last → all. */
  cycleHold(dir: 1 | -1): void {
    if (!this.moveCount) return;
    const n = this.moveCount + 1, at = this.hold === null ? 0 : this.hold + 1;
    const next = (at + dir + n) % n;
    this.hold = next === 0 ? null : next - 1;
  }

  zoomBy(f: number): void {
    this.zoomK = Math.min(4, Math.max(0.35, this.zoomK * f));
  }

  setKey(code: string, isDown: boolean): boolean {
    if (!isDown) return false;
    if (code === "ArrowRight" || code === "KeyD") {
      const matches = this.catalogue.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.game === this.game);
      const at = matches.findIndex(({ index }) => index === this.index);
      this.index = matches[(at + 1) % matches.length]?.index ?? (this.index + 1) % this.count;
      return true;
    }
    if (code === "ArrowLeft" || code === "KeyA") {
      const matches = this.catalogue.map((entry, index) => ({ entry, index })).filter(({ entry }) => entry.game === this.game);
      const at = matches.findIndex(({ index }) => index === this.index);
      this.index = matches[(at + matches.length - 1) % matches.length]?.index ?? (this.index + this.count - 1) % this.count;
      return true;
    }
    if (code === "ArrowUp" || code === "ArrowDown") {
      this.cycleHold(code === "ArrowDown" ? 1 : -1);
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

export class ViewerRenderer<Img, Frame> extends PixelPainter<Img, Frame> {
  private readonly sim: ViewerSim;
  private readonly catalogue: CatalogueEntry[];
  private fb: Framebuffer3D;
  private lastIndex = -1;
  private entryStarted = 0;

  constructor(backend: PixelBackend<Img, Frame>, sim: ViewerSim, catalogue: CatalogueEntry[], w: number, h: number) {
    super(backend, w, h);
    this.sim = sim;
    this.catalogue = catalogue;
    sim.catalogue = catalogue;
    this.fb = ensureFB(null, w, h);
  }

  override resize(width: number, height: number): void {
    super.resize(width, height);
    this.fb = ensureFB(this.fb, width, height);
  }

  draw(): Frame {
    const s = this.sim;
    const fb = this.fb;
    const entry = this.catalogue[s.index % this.catalogue.length];
    const mesh = entry.mesh;
    if (s.index !== this.lastIndex) {
      this.lastIndex = s.index;
      this.entryStarted = s.t;
      s.hold = null;
    }
    const preview = entry.preview;
    const moves = preview?.moves?.() ?? [];
    s.moveCount = moves.length;
    if (s.hold !== null && s.hold >= moves.length) s.hold = null;
    // A rig preview centres on its rig; a scene preview (a boss attack) keeps the wide shot.
    const focus = preview?.focus?.();
    const wide = preview && !focus;
    const target = { x: 0, y: wide ? 20 : 0, z: wide ? 8 : focus ? focus.z : mesh.cz };
    const dist = Math.max(40, (wide ? 210 : Math.max(60, (focus?.rad ?? mesh.rad) * 3.4)) * s.zoomK);
    const pitch = preview ? Math.max(0.57, s.pitch) : s.pitch;
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const eye = { x: target.x + Math.cos(s.yaw) * dist * cp, y: target.y + Math.sin(s.yaw) * dist * cp, z: target.z + dist * sp };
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
    let status = "";
    if (preview) {
      let elapsed = s.t - this.entryStarted;
      if (s.hold !== null) {
        // Hold one move: loop its span of the timeline.
        const start = moves.slice(0, s.hold).reduce((n, m) => n + m.ticks, 0);
        elapsed = start + (elapsed % moves[s.hold].ticks);
      }
      status = preview.draw(fb, cam, elapsed);
      if (moves.length) status = s.hold === null ? `${status}  (TAP TO HOLD)` : `< ${status} >  HELD`;
    } else {
      fb.drawMesh(cam, mesh, 0, 0, 0, 0, 1, 1);
    }
    fb.setLights(null);
    this.blitFB(fb);

    this.rect(0, 0, this.W, 27, "#101725", 0.94);
    this.strokeRect(3, 3, this.W / 2 - 5, 21, "#75839c");
    this.strokeRect(this.W / 2 + 2, 3, this.W / 2 - 5, 21, "#75839c");
    const truncate = (text: string, width: number) => text.toUpperCase().slice(0, Math.max(1, Math.floor((width - 15) / 6)));
    this.text(truncate(s.game.replace(/-/g, " "), this.W / 2), 8, 10, "#fff2a0");
    this.text(truncate(entry.name, this.W / 2), this.W / 2 + 7, 10, "#fff2a0");
    this.text("V", this.W / 2 - 10, 10, "#8b98bc");
    this.text("V", this.W - 10, 10, "#8b98bc");
    this.text(status || `${mesh.tris.length} TRIS`, 4, this.H - 39, preview?.color ?? "#8b98bc");
    this.rect(0, this.H - 27, this.W, 27, "#101725", 0.94);
    this.text(s.auto ? "SPIN ON" : "SPIN OFF", 5, this.H - 16, "#e4e8ef");
    this.text(s.playing ? "PAUSE" : "PLAY", this.W / 3 + 5, this.H - 16, "#e4e8ef");
    this.text("-", this.W * 2 / 3 + 10, this.H - 16, "#e4e8ef");
    this.text("+", this.W * 5 / 6 + 10, this.H - 16, "#e4e8ef");
    if (s.menu) {
      const choices = s.choices;
      this.rect(3, 28, this.W - 6, this.H - 32, "#101725", 0.97);
      this.strokeRect(3, 28, this.W - 6, this.H - 32, "#75839c");
      choices.slice(s.page * s.pageSize, (s.page + 1) * s.pageSize).forEach((choice, row) => {
        const y = 32 + row * 20;
        if (choice.index === s.index || (s.menu === "game" && this.catalogue[choice.index].game === s.game)) this.rect(6, y, this.W - 12, 18, "#344259");
        this.text(truncate(choice.label.replace(/-/g, " "), this.W - 20), 10, y + 6, "#e4e8ef");
      });
      this.text("< PREV", 10, this.H - 25, "#fff2a0");
      this.text(`${s.page + 1}/${Math.max(1, Math.ceil(choices.length / s.pageSize))}`, this.W / 2 - 8, this.H - 25, "#8b98bc");
      this.text("NEXT >", this.W - 48, this.H - 25, "#fff2a0");
    }
    return this.snapshot();
  }
}
