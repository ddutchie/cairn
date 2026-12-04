/**
 * The harness home page (no `?g=`): runs the shared `ArcadeMenu` + `ArcadeRenderer`
 * on the canvas, with size, zoom, touch and Duo cut-out pickers synced to the URL.
 */
import { ArcadeMenu, type ArcadeGameId } from "@cairn/shared/arcade/menu";
import { ArcadeRenderer } from "@cairn/shared/arcade/menu-render";
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { playEvents } from "@app/components/arcade/sound";
import { attachWindowTools, bindCanvasInput, hudFor, mountToolbar, panel } from "./harness";

export function showHome(): void {
  const q = new URLSearchParams(location.search);
  const opts = {
    w: q.get("w") ?? "233",
    h: q.get("h") ?? "320",
    k: q.get("k") ?? "2",
    touch: q.get("touch") === "1",
    duo: q.get("duo") === "1",
    prof: q.get("prof") === "1",
  };
  let W = +opts.w;
  let H = +opts.h;
  let K = +opts.k;

  const params = (): URLSearchParams => {
    const p = new URLSearchParams({ w: opts.w, h: opts.h, k: opts.k });
    if (opts.touch) p.set("touch", "1");
    if (opts.duo) p.set("duo", "1");
    if (opts.prof) p.set("prof", "1");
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

  mountToolbar(optsEl, opts, syncLayout, rebuildForInputMode, () => {
    // No live renderer to attach here; arming the flag carries prof=1 into the picked game.
    history.replaceState(null, "", `?${params()}`);
  });

  // Way into the sim-free model viewer (?g=models), keeping the current viewport options.
  const modelsLink = document.createElement("a");
  modelsLink.href = "#";
  modelsLink.textContent = "Models";
  modelsLink.title = "Inspect the shared model catalogue (?g=models)";
  modelsLink.onclick = (e) => {
    e.preventDefault();
    location.search = `?g=models&${params()}`;
  };

  // Way into the cave explorer (?g=caves): A Little Fire cavern maps by seed.
  const cavesLink = document.createElement("a");
  cavesLink.href = "#";
  cavesLink.textContent = "Caves";
  cavesLink.title = "Map A Little Fire caverns by seed (?g=caves)";
  cavesLink.onclick = (e) => {
    e.preventDefault();
    location.search = `?g=caves&${params()}`;
  };
  const links = document.createElement("div");
  links.className = "links";
  links.append(modelsLink, cavesLink);
  optsEl.append(panel.group("Go to", [links]));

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
