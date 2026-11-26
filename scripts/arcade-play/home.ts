/**
 * The harness home page (no `?g=`): runs the shared `ArcadeMenu` + `ArcadeRenderer`
 * on the canvas, with size, zoom, touch and Duo cut-out pickers synced to the URL.
 */
import { ArcadeMenu, type ArcadeGameId } from "@cairn/shared/arcade/menu";
import { ArcadeRenderer } from "@cairn/shared/arcade/menu-render";
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { playEvents } from "@app/components/arcade/sound";
import { attachWindowTools, bindCanvasInput, hudFor } from "./harness";

const SIZES: [string, string][] = [
  ["233x320", "Duo folded (233×320)"],
  ["320x320", "Duo unfolded (320×320)"],
  ["440x320", "Desktop wide (440×320)"],
];

export function showHome(): void {
  const q = new URLSearchParams(location.search);
  const opts = {
    w: q.get("w") ?? "233",
    h: q.get("h") ?? "320",
    k: q.get("k") ?? "2",
    touch: q.get("touch") === "1",
    duo: q.get("duo") === "1",
  };
  let W = +opts.w;
  let H = +opts.h;
  let K = +opts.k;

  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...kids);
    return node;
  };

  const params = (): URLSearchParams => {
    const p = new URLSearchParams({ w: opts.w, h: opts.h, k: opts.k });
    if (opts.touch) p.set("touch", "1");
    if (opts.duo) p.set("duo", "1");
    return p;
  };

  const canvas = document.getElementById("c") as HTMLCanvasElement;
  const ms = document.getElementById("ms")!;
  const optsEl = document.getElementById("opts")!;
  optsEl.hidden = false;

  const applyCanvasCss = () => {
    canvas.style.width = W * K + "px";
    canvas.style.height = H * K + "px";
  };

  let navigating = false;
  const onPick = (id: ArcadeGameId) => {
    navigating = true;
    const gameId = id === "office" ? "workspace" : id;
    location.search = `?g=${gameId}&${params()}`;
  };

  const createMenu = (page = 0, selected = 0): ArcadeMenu => {
    const m = new ArcadeMenu({
      width: W,
      height: H,
      hud: hudFor(opts.duo),
      inputMode: opts.touch ? "touch" : "pointer",
      onPick,
    });
    if (page > 0) {
      m.setPage(page, false);
      m.events.length = 0;
    }
    m.selected = Math.min(selected, Math.max(0, m.cards.length - 1));
    return m;
  };

  const backend = createCanvasBackend(canvas);
  let menu = createMenu();
  let ren = new ArcadeRenderer(backend, menu);
  applyCanvasCss();

  const syncLayout = () => {
    W = +opts.w;
    H = +opts.h;
    K = +opts.k;
    history.replaceState(null, "", `?${params()}`);
    applyCanvasCss();
    ren.resize(W, H, hudFor(opts.duo));
  };

  const rebuildForInputMode = () => {
    history.replaceState(null, "", `?${params()}`);
    const prevPage = menu.page;
    const prevSelected = menu.selected;
    menu = createMenu(prevPage, prevSelected);
    ren = new ArcadeRenderer(backend, menu);
    applyCanvasCss();
  };

  const size = el("select", {}, ...SIZES.map(([value, label]) => el("option", { value }, label)));
  const current = `${opts.w}x${opts.h}`;
  if (!SIZES.some(([v]) => v === current)) size.append(el("option", { value: current }, current.replace("x", "×")));
  size.value = current;
  size.onchange = () => {
    [opts.w, opts.h] = size.value.split("x");
    syncLayout();
  };

  const zoom = el("select", {}, ...["1", "2", "3", "4"].map((value) => el("option", { value }, `${value}×`)));
  zoom.value = opts.k;
  zoom.onchange = () => {
    opts.k = zoom.value;
    syncLayout();
  };

  const check = (key: "touch" | "duo", label: string, onChange: () => void) => {
    const box = el("input", { type: "checkbox", checked: opts[key] });
    box.onchange = () => {
      opts[key] = box.checked;
      onChange();
    };
    return el("label", {}, box, label);
  };

  optsEl.append(
    el("label", {}, "Size", size),
    el("label", {}, "Zoom", zoom),
    check("touch", "Touch input", rebuildForInputMode),
    check("duo", "Duo cut-out", syncLayout),
  );

  attachWindowTools(() => menu, () => ren);
  bindCanvasInput(canvas, {
    getSize: () => ({ W, H }),
    isTouch: () => opts.touch,
    down: (x, y) => menu.down(x, y),
    move: (x, y) => menu.move(x, y),
    up: () => menu.up(),
    cancel: () => menu.up(),
    setKey: (code, down) => menu.setKey(code, down),
  });

  const win = window as any;
  let last = performance.now(), acc = 0, drawT = 0, frames = 0;
  const tick = (now: number) => {
    if (navigating) return;
    acc += Math.min(100, now - last);
    last = now;
    if (win.paused) acc = 0;
    while (acc >= 1000 / 60) {
      menu.step();
      playEvents(menu.events);
      if (navigating) return;
      acc -= 1000 / 60;
    }
    const t = performance.now();
    ren.draw();
    drawT += performance.now() - t;
    if (++frames % 30 === 0) {
      ms.textContent = `menu ${W}x${H} draw ${(drawT / 30).toFixed(1)}ms cols=${menu.cols} page=${menu.page + 1}/${menu.pageCount}`;
      drawT = 0;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
