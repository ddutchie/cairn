/**
 * Cave explorer harness (?g=caves): a top-down map of any A Little Fire cavern
 * seed, beside the game's own 3D view of the spot you click.
 *
 * URL: ?g=caves&seed=<n>&style=<0-3|auto>&at=<x>,<y>&w=<width>&h=<height>&k=<zoom>
 * Map: drag to pan, wheel to zoom, click to look there in 3D, [ and ] step the
 * seed. 3D: Walk steps the sim so the hero can be driven with the keys (foes
 * stay off unless Foes is ticked). Console: window.cave, window.sim, window.ren.
 * See docs/arcade-play.md.
 */
import { createCanvasBackend } from "@app/components/arcade/pixel/canvas-backend";
import { buildCave, CAVE_STYLES, CAVE_TILE, caveTileKey } from "@cairn/shared/arcade/little-fire/cave";
import { CAVE_STEP } from "@cairn/shared/arcade/little-fire/cave-relief";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { findGame } from "./games";
import { attachWindowTools, bindCanvasInput, hudFor } from "./harness";

type Cave = ReturnType<typeof buildCave>;
type Tile = Cave["world"]["floor"] extends Map<number, infer T> ? T : never;

const q = new URLSearchParams(location.search);
const state = {
  seed: Number(q.get("seed") ?? 1) || 0,
  style: q.get("style") ?? "auto",
  w: q.get("w") ?? "320",
  h: q.get("h") ?? "320",
  k: q.get("k") ?? "2",
  color: q.get("color") ?? "height",
};

// ---------------------------------------------------------------- layout

document.body.style.cssText += "height:100vh;box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden";
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  // Plain props: `style` may be a CSS string, which the DOM types reject.
  const node: HTMLElementTagNameMap[K] = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
};
const css = document.createElement("style");
css.textContent = `
  .cx { display: flex; gap: 8px; flex: 1; min-height: 0; margin-top: 6px; }
  .cx-side { width: 250px; flex: none; display: flex; flex-direction: column; gap: 6px; overflow: auto; }
  .cx-map { flex: 1; min-width: 0; position: relative; background: #05060a; }
  .cx-map canvas { width: 100%; height: 100%; margin: 0; cursor: crosshair; image-rendering: auto; }
  .cx-view { flex: none; max-width: 40vw; display: flex; flex-direction: column; gap: 6px; }
  .cx-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .cx-box { border: 1px solid #252a3a; padding: 6px; white-space: pre-wrap; line-height: 1.4; }
  .cx-regions button { display: block; width: 100%; text-align: left; background: none; border: 0; color: inherit; font: inherit; padding: 2px 4px; cursor: pointer; }
  .cx-regions button:hover, .cx-regions button.on { background: #1b2033; }
  .cx-legend span { display: inline-flex; align-items: center; gap: 3px; margin-right: 8px; }
  .cx-legend i { display: inline-block; width: 9px; height: 9px; }
  input[type=number] { width: 80px; }
`;
document.head.append(css);

const home = document.getElementById("home") as HTMLAnchorElement;
home.href = `./?w=${state.w}&h=${state.h}&k=${state.k}`;
home.hidden = false;
const ms = document.getElementById("ms")!;
const view3d = document.getElementById("c") as HTMLCanvasElement;

const seedInput = el("input", { type: "number", value: String(state.seed) });
const styleSelect = el("select", {}, el("option", { value: "auto" }, "Style: auto"),
  ...CAVE_STYLES.map((style, i) => el("option", { value: String(i) }, style.name)));
styleSelect.value = state.style;
const colorSelect = el("select", {}, ...[["height", "Colour: height"], ["base", "Colour: level"], ["relief", "Colour: relief"],
  ["route", "Colour: route"], ["region", "Colour: chamber"]].map(([value, label]) => el("option", { value }, label)));
colorSelect.value = state.color;
const button = (label: string, onclick: () => void) => el("button", { onclick }, label);

const LAYERS = {
  edges: ["Ledges", true], bridges: ["Bridges", true], water: ["Water", true], crypt: ["Crypt", false], blocked: ["Solid", false], props: ["Props", true], crystals: ["Crystals", true],
  lamps: ["Lamps", false], routes: ["Routes", true], gates: ["Gates", true], labels: ["Labels", true],
} as const satisfies Record<string, readonly [string, boolean]>;
type Layer = keyof typeof LAYERS;
const layers = Object.fromEntries(Object.entries(LAYERS).map(([key, [, on]]) => [key, on])) as Record<Layer, boolean>;
const layerBoxes = Object.entries(LAYERS).map(([key, [label]]) => {
  const box = el("input", { type: "checkbox", checked: layers[key as Layer] });
  box.onchange = () => {
    layers[key as Layer] = box.checked;
    drawMap();
  };
  return el("label", {}, box, label);
});

const stats = el("div", { className: "cx-box" });
const hover = el("div", { className: "cx-box" }, "Hover the map for a tile.");
const regionList = el("div", { className: "cx-box cx-regions" });
const legend = el("div", { className: "cx-box cx-legend" });
const side = el("div", { className: "cx-side" },
  el("div", { className: "cx-row" }, button("◀", () => setSeed(state.seed - 1)), seedInput, button("▶", () => setSeed(state.seed + 1)),
    button("Random", () => setSeed(Math.floor(Math.random() * 1e6)))),
  el("div", { className: "cx-row" }, styleSelect, colorSelect),
  el("div", { className: "cx-row" }, ...layerBoxes),
  stats, legend, regionList, hover);

const mapCanvas = el("canvas");
const mapWrap = el("div", { className: "cx-map" }, mapCanvas);

const walkBox = el("input", { type: "checkbox" });
const foesBox = el("input", { type: "checkbox" });
const viewInfo = el("div", { className: "cx-box" }, "Click the map to look there.");
const sizeSelect = el("select", {}, ...["233x320", "320x320", "440x320"].map(v => el("option", { value: v }, v.replace("x", "×"))));
sizeSelect.value = `${state.w}x${state.h}`;
const zoomSelect = el("select", {}, ...["1", "2", "3"].map(v => el("option", { value: v }, `${v}×`)));
zoomSelect.value = state.k;
const viewPanel = el("div", { className: "cx-view" },
  el("div", { className: "cx-row" }, sizeSelect, zoomSelect, el("label", {}, walkBox, "Walk"), el("label", {}, foesBox, "Foes")),
  view3d, viewInfo);

document.getElementById("opts")!.remove();
document.body.append(el("div", { className: "cx" }, side, mapWrap, viewPanel));

// ---------------------------------------------------------------- cave

let cave!: Cave;
let tileRegion = new Map<number, number>();
let zMin = 0, zMax = 0;

const styleIndex = () => (state.style === "auto" ? undefined : Number(state.style));

function regionAt(x: number, y: number): number {
  let best = 0, bestD = Infinity;
  for (let i = 0; i < cave.regions.length; i++) {
    const r = cave.regions[i];
    const d = Math.hypot(x - r.x, y - r.origin);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best;
}

function build(): void {
  cave = buildCave(state.seed, styleIndex());
  (window as unknown as { cave: Cave }).cave = cave;
  tileRegion = new Map();
  zMin = Infinity;
  zMax = -Infinity;
  for (const [key, tile] of cave.world.floor) {
    tileRegion.set(key, regionAt(tile.x + CAVE_TILE / 2, tile.y + CAVE_TILE / 2));
    zMin = Math.min(zMin, tile.z);
    zMax = Math.max(zMax, tile.z);
  }
  const all = <T>(buckets: ReadonlyMap<number, T[]>) => [...buckets.values()].flat();
  const tunnels = cave.tunnels.filter(Boolean).length, links = cave.galleryLinks.filter(Boolean).length;
  const overpasses = cave.overpasses.filter(Boolean).length;
  stats.textContent = [
    `${cave.style.name} · ${cave.archetype.toUpperCase()} · seed ${state.seed}`,
    `${cave.world.floor.size} tiles · z ${zMax} to ${zMin}`,
    `${cave.regions.length} chambers · ${cave.edges.length} edges · ${tunnels + links + overpasses} loops`,
    `${cave.world.decks.size} bridge deck tiles · ${cave.sideZones.length} side zones`,
    `${cave.wings.length} grottoes · ${cave.world.pots.length} pots · ${all(cave.scenery.crystals).length} crystals`,
    `${cave.ruins.length / 20} courtyards · ${cave.wards.filter(Boolean).length} wards · ${all(cave.scenery.lamps).length} lamps`,
  ].join("\n");
  regionList.replaceChildren(...cave.regions.map((region, i) => {
    const tags = [
      region.shape,
      region.kind ?? region.role,
      region.objective !== "none" ? region.objective : "",
      region.reward ? `reward:${region.reward}` : "",
      cave.tunnels[i] ? "tunnel" : "", cave.overpasses[i] ? "overpass" : "",
      cave.wards[i] ? "ward" : "",
      cave.sluice.index === i ? "sluice" : "",
    ].filter(Boolean).join(" · ");
    return button(`${i} ${region.name}  ${region.level}\n   ${tags}`, () => {
      centreOn(region.x, region.origin);
      lookAt(region.x, region.origin);
    });
  }));
  for (const b of regionList.children) (b as HTMLElement).style.whiteSpace = "pre";
  syncUrl();
}

function setSeed(seed: number): void {
  state.seed = seed;
  seedInput.value = String(seed);
  build();
  fitView();
  look = null;
  syncSimCave();
  drawMap();
}

seedInput.onchange = () => setSeed(Number(seedInput.value) || 0);
styleSelect.onchange = () => {
  state.style = styleSelect.value;
  setSeed(state.seed);
};
colorSelect.onchange = () => {
  state.color = colorSelect.value;
  syncUrl();
  drawMap();
};

function syncUrl(): void {
  const p = new URLSearchParams({ g: "caves", seed: String(state.seed), w: state.w, h: state.h, k: state.k });
  if (state.style !== "auto") p.set("style", state.style);
  if (state.color !== "height") p.set("color", state.color);
  if (look) p.set("at", `${Math.round(look.x)},${Math.round(look.y)}`);
  history.replaceState(null, "", `?${p}`);
}

// ---------------------------------------------------------------- map view

/** World point at the map centre and pixels per world unit. North is up. */
const camera = { x: 0, y: 0, scale: 1 };
let look: { x: number; y: number } | null = null;
let dpr = 1;

function fitView(): void {
  const width = mapWrap.clientWidth || 600;
  camera.scale = Math.min(3, Math.max(0.15, (width - 40) / (2 * cave.world.halfWidth + 24)));
  camera.x = 0;
  // Start on the entrance chamber, at the bottom of the screen.
  camera.y = cave.regions[0].origin + (mapWrap.clientHeight / 2 - 80) / camera.scale;
}

function centreOn(x: number, y: number): void {
  camera.x = x;
  camera.y = y;
  drawMap();
}

const toScreen = (x: number, y: number) => ({
  x: (x - camera.x) * camera.scale + mapCanvas.width / dpr / 2,
  y: mapCanvas.height / dpr / 2 - (y - camera.y) * camera.scale,
});
const toWorld = (sx: number, sy: number) => ({
  x: (sx - mapCanvas.width / dpr / 2) / camera.scale + camera.x,
  y: (mapCanvas.height / dpr / 2 - sy) / camera.scale + camera.y,
});

const hsl = (h: number, s: number, l: number, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
const ROUTE_COLORS = {
  chamber: "#5b6276", passage: "#c9a45c", tunnel: "#c46bd6", grotto: "#e07fb8", overpass: "#6fb7ff", other: "#4f8f88",
} as const;

function routeOf(key: number, tile: Tile): keyof typeof ROUTE_COLORS {
  if (cave.wings.some(w => Math.abs(tile.x + 6 - w.x) < 36 && Math.abs(tile.y + 6 - w.y) <= 42)) {
    if (cave.tunnelTiles.has(key)) return "grotto";
  }
  if (cave.tunnelTiles.has(key)) return "tunnel";
  if (cave.overpassTiles.has(key)) return "overpass";
  if (cave.mainPassage.has(key)) return "passage";
  const region = cave.regions[tileRegion.get(key) ?? 0];
  if (Math.abs(tile.x + 6 - region.x) < region.width && Math.abs(tile.y + 6 - region.origin) < region.depth) return "chamber";
  return "other";
}

function tileColor(key: number, tile: Tile): string {
  const span = Math.max(1, zMax - zMin);
  const ramp = (z: number) => {
    const t = (z - zMin) / span;
    // Deep blue at the bottom, through violet, to amber at the top.
    return hsl((230 + 165 * t) % 360, 35 + 25 * t, 20 + 48 * t);
  };
  switch (state.color) {
    case "base": return ramp(tile.base);
    case "relief": {
      const d = tile.z - tile.base;
      return d === 0 ? "#3a3f4f" : d > 0 ? hsl(35, 60, Math.min(75, 40 + d * 2)) : hsl(210, 55, Math.max(20, 45 + d * 2));
    }
    case "route": return ROUTE_COLORS[routeOf(key, tile)];
    case "region": {
      const index = tileRegion.get(key) ?? 0;
      return hsl((index * 137.5) % 360, 40, 30 + Math.max(-10, Math.min(20, tile.z - tile.base)));
    }
    default: return ramp(tile.z);
  }
}

function drawLegend(): void {
  const swatch = (color: string, label: string) => el("span", {}, el("i", { style: `background:${color}` }), label);
  const items: HTMLElement[] = [];
  if (state.color === "route") for (const [name, color] of Object.entries(ROUTE_COLORS)) items.push(swatch(color, name));
  else if (state.color === "relief") items.push(swatch(hsl(35, 60, 55), "raised"), swatch("#3a3f4f", "level"), swatch(hsl(210, 55, 35), "sunk"));
  else if (state.color !== "region") items.push(swatch(hsl(35, 60, 68), `${zMax}`), swatch(hsl(230, 35, 20), `${zMin}`));
  items.push(swatch("#ff5a4f", "cliff"), swatch("#3fa9ff", "water"), swatch("#ffb347", "pot"), swatch("#7dff9a", "healing pot"),
    swatch("#7ff4ff", "crystal"), swatch("#b48cff", "ward"), swatch("#ffe066", "lamp/chest"));
  legend.replaceChildren(...items);
}

function drawMap(): void {
  const ctx = mapCanvas.getContext("2d")!;
  const w = mapCanvas.width / dpr, h = mapCanvas.height / dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#05060a";
  ctx.fillRect(0, 0, w, h);
  const s = camera.scale;
  const lo = toWorld(0, h), hi = toWorld(w, 0);
  const visible = (x: number, y: number, pad = CAVE_TILE) => x > lo.x - pad && x < hi.x + pad && y > lo.y - pad && y < hi.y + pad;
  const size = CAVE_TILE * s + 0.5;
  const { floor } = cave.world;

  for (const [key, tile] of floor) {
    if (!visible(tile.x, tile.y)) continue;
    const p = toScreen(tile.x, tile.y + CAVE_TILE);
    ctx.fillStyle = tileColor(key, tile);
    ctx.fillRect(p.x, p.y, size, size);
  }

  if (layers.water) {
    ctx.fillStyle = "rgba(63,169,255,0.45)";
    for (const cell of cave.world.water) {
      if (!visible(cell.x, cell.y)) continue;
      const p = toScreen(cell.x, cell.y + CAVE_TILE);
      ctx.fillRect(p.x, p.y, size, size);
    }
  }
  // Bridge decks over the passage: pale stone with the passage showing through the gaps in the hatching.
  if (layers.bridges) {
    for (const deck of cave.world.decks.values()) {
      if (!visible(deck.x, deck.y)) continue;
      const p = toScreen(deck.x, deck.y + CAVE_TILE);
      ctx.fillStyle = "rgba(220,232,255,0.55)";
      ctx.fillRect(p.x, p.y, size, size);
      ctx.strokeStyle = "rgba(40,60,100,0.8)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y + size);
      ctx.lineTo(p.x + size, p.y);
      ctx.stroke();
    }
  }
  // Built crypt stone: an inset outline per dressed tile, and a gold box round each side vault.
  if (layers.crypt) {
    ctx.strokeStyle = "rgba(240,226,190,0.7)";
    ctx.lineWidth = 1;
    for (const key of cave.built) {
      const tile = floor.get(key);
      if (!tile || !visible(tile.x, tile.y)) continue;
      const p = toScreen(tile.x, tile.y + CAVE_TILE);
      ctx.strokeRect(p.x + 1.5, p.y + 1.5, Math.max(1, size - 3), Math.max(1, size - 3));
    }
    ctx.strokeStyle = "#ffcf5a";
    ctx.lineWidth = 2;
    for (const cell of cave.cryptCells) {
      if (!visible(cell.x, cell.y)) continue;
      // The doorway tile through the far vault tile (centred on cell.x), two rows deep.
      const x0 = Math.min(cell.door.x, cell.x - 6), x1 = Math.max(cell.door.x, cell.x - 6) + CAVE_TILE;
      const a = toScreen(x0, cell.door.y + 2 * CAVE_TILE), b = toScreen(x1, cell.door.y);
      ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
    }
  }
  if (layers.blocked) {
    ctx.fillStyle = "rgba(255,40,40,0.35)";
    for (const key of cave.blocked) {
      const tile = floor.get(key);
      if (!tile || !visible(tile.x, tile.y)) continue;
      const p = toScreen(tile.x, tile.y + CAVE_TILE);
      ctx.fillRect(p.x, p.y, size, size);
    }
  }

  // Edges: rock walls where the floor ends, cliffs where it drops more than a tread, treads otherwise.
  if (layers.edges) {
    const wall: number[] = [], cliff: number[] = [], tread: number[] = [];
    for (const tile of floor.values()) {
      if (!visible(tile.x, tile.y)) continue;
      for (const [dx, dy] of [[CAVE_TILE, 0], [-CAVE_TILE, 0], [0, CAVE_TILE], [0, -CAVE_TILE]]) {
        const other = floor.get(caveTileKey(tile.x + dx, tile.y + dy));
        const x0 = dx > 0 ? tile.x + CAVE_TILE : tile.x, y0 = dy > 0 ? tile.y + CAVE_TILE : tile.y;
        const seg = dx ? [x0, tile.y, x0, tile.y + CAVE_TILE] : [tile.x, y0, tile.x + CAVE_TILE, y0];
        if (!other) wall.push(...seg);
        else if ((dx > 0 || dy > 0) && Math.abs(other.z - tile.z) > CAVE_STEP) cliff.push(...seg);
        else if ((dx > 0 || dy > 0) && other.z !== tile.z && s >= 0.6) tread.push(...seg);
      }
    }
    const stroke = (segs: number[], color: string, width: number) => {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      for (let i = 0; i < segs.length; i += 4) {
        const a = toScreen(segs[i], segs[i + 1]), b = toScreen(segs[i + 2], segs[i + 3]);
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    };
    stroke(tread, "rgba(255,255,255,0.25)", 1);
    stroke(wall, "#9aa3bd", Math.max(1, s * 1.2));
    stroke(cliff, "#ff5a4f", Math.max(1.5, s * 1.5));
  }

  const dot = (x: number, y: number, r: number, fill: string, strokeColor?: string) => {
    if (!visible(x, y, 40)) return;
    const p = toScreen(x, y);
    ctx.beginPath();
    ctx.arc(p.x, p.y, Math.max(1.5, r * s), 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    if (strokeColor) {
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
  };
  const square = (x: number, y: number, half: number, fill: string) => {
    if (!visible(x, y, 40)) return;
    const p = toScreen(x - half, y + half);
    ctx.fillStyle = fill;
    ctx.fillRect(p.x, p.y, Math.max(2, 2 * half * s), Math.max(2, 2 * half * s));
  };
  const diamond = (x: number, y: number, r: number, fill: string, strokeColor?: string) => {
    if (!visible(x, y, 40)) return;
    const p = toScreen(x, y), d = Math.max(2, r * s);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - d);
    ctx.lineTo(p.x + d, p.y);
    ctx.lineTo(p.x, p.y + d);
    ctx.lineTo(p.x - d, p.y);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (strokeColor) {
      ctx.strokeStyle = strokeColor;
      ctx.stroke();
    }
  };

  if (layers.props) {
    for (const ruin of cave.ruins) square(ruin.x, ruin.y, ruin.kind === "column" ? 3 : 1.5, "rgba(210,200,180,0.7)");
    for (const pillar of cave.world.pillars) dot(pillar.x, pillar.y, pillar.radius, "#6d6a78");
    for (const prop of cave.world.decor) square(prop.x, prop.y, 4, "#a0603a");
    for (const pot of cave.world.pots) dot(pot.x, pot.y, 4, pot.healing ? "#7dff9a" : "#ffb347", "#000");
    for (const spring of cave.springs) dot(spring.x, spring.y, 8, "rgba(63,169,255,0.6)", "#bfe6ff");
    for (const fall of cave.falls) dot(fall.x, fall.y, 4, "#bfe6ff");
    for (const secret of cave.world.secrets) square(secret.x, secret.y, 5, "rgba(255,90,220,0.6)");
    for (const ward of cave.wards) if (ward) diamond(ward.x, ward.y, 7, "#b48cff", "#fff");
    square(cave.sluice.x, cave.sluice.y, 5, "#ffd23f");
    diamond(cave.chest.x, cave.chest.y, 9, "#ffe066", "#000");
  }
  if (layers.crystals) {
    for (const bucket of cave.scenery.crystals.values()) {
      for (const crystal of bucket) diamond(crystal.x, crystal.y, crystal.scale * 4, "#7ff4ff", crystal.scale >= 0.6 ? "#fff" : undefined);
    }
  }
  if (layers.lamps) for (const bucket of cave.scenery.lamps.values()) for (const lamp of bucket) dot(lamp.x, lamp.y, 2.5, lamp.tint === "violet" ? "#c27ae8" : lamp.tint === "blue" ? "#7fc4ff" : "#ffe066");

  if (layers.routes) {
    ctx.setLineDash([]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = "rgba(255,255,255,0.55)";
    for (const region of cave.regions) {
      ctx.beginPath();
      region.passage.forEach((point, i) => {
        const p = toScreen(point.x, point.y);
        if (i) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      });
      ctx.stroke();
    }
    const link = (a: { x: number; y: number }, b: { x: number; y: number }, color: string) => {
      const pa = toScreen(a.x, a.y), pb = toScreen(b.x, b.y);
      ctx.strokeStyle = color;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(pa.x, pa.y);
      ctx.lineTo(pb.x, pb.y);
      ctx.stroke();
      ctx.setLineDash([]);
      dot(a.x, a.y, 3, color);
      dot(b.x, b.y, 3, color);
    };
    for (const tunnel of cave.tunnels) if (tunnel) link(tunnel.start, tunnel.end, "#e07fdb");
    for (const overpass of cave.overpasses) if (overpass) link(overpass.start, overpass.end, "#6fb7ff");
    for (const gallery of cave.galleryLinks) if (gallery) link(gallery.start, gallery.end, "#5fd3c6");
    for (const wing of cave.wings) dot(wing.x, wing.y, 3, "#e07fb8", "#fff");
  }
  if (layers.gates) {
    ctx.strokeStyle = "rgba(255,120,80,0.95)";
    ctx.lineWidth = 2.5;
    for (const gate of cave.gates) {
      const a = gate.axis === "ew"
        ? toScreen(gate.x - gate.halfSpan, gate.y + CAVE_TILE)
        : toScreen(gate.x + CAVE_TILE / 2, gate.y - gate.halfSpan);
      const b = gate.axis === "ew"
        ? toScreen(gate.x + gate.halfSpan, gate.y + CAVE_TILE)
        : toScreen(gate.x + CAVE_TILE / 2, gate.y + gate.halfSpan);
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }
  if (layers.labels) {
    ctx.font = "11px ui-monospace, monospace";
    ctx.textAlign = "center";
    for (const [i, region] of cave.regions.entries()) {
      if (!visible(region.x, region.origin, 200)) continue;
      const p = toScreen(region.x, region.origin);
      const text = `${i} ${region.name} · ${region.shape} · ${region.objective !== "none" ? region.objective : region.role}`;
      ctx.fillStyle = "rgba(0,0,0,0.6)";
      ctx.fillRect(p.x - ctx.measureText(text).width / 2 - 3, p.y - 10, ctx.measureText(text).width + 6, 14);
      ctx.fillStyle = "#fff";
      ctx.fillText(text, p.x, p.y + 1);
    }
  }

  // Where the 3D view is looking, and the hero once it walks.
  const hero = sim.cave ? sim.hero : null;
  const mark = hero ?? look;
  if (mark) {
    const p = toScreen(mark.x, mark.y);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "#ff8a3d";
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2);
    ctx.fill();
  }
  drawLegend();
}

function describe(x: number, y: number): string {
  const key = caveTileKey(x, y);
  const tile = cave.world.floor.get(key);
  if (!tile) return `${Math.round(x)}, ${Math.round(y)}\nrock`;
  const region = cave.regions[tileRegion.get(key) ?? 0];
  const near = (items: Iterable<{ x: number; y: number }>, radius: number) => [...items].filter(item => Math.hypot(item.x - x, item.y - y) < radius).length;
  const crystals = [...cave.scenery.crystals.values()].flat();
  const props = [
    ["pot", near(cave.world.pots, 10)], ["decor", near(cave.world.decor, 10)], ["crystal", near(crystals, 10)],
    ["ruin", near(cave.ruins, 10)], ["pillar", near(cave.world.pillars, 12)],
  ].filter(([, n]) => n).map(([name, n]) => `${n} ${name}`);
  const flags = [
    routeOf(key, tile),
    cave.world.water.some(cell => cell.x === tile.x && cell.y === tile.y) ? "water" : "",
    cave.sluice.lakeCells.has(key) ? "lake" : "",
    cave.blocked.has(key) ? "solid" : "",
    cave.built.has(key) ? "built" : "",
  ].filter(Boolean);
  return [
    `tile ${tile.x}, ${tile.y} (col ${tile.x / CAVE_TILE}, row ${tile.y / CAVE_TILE})`,
    `z ${tile.z} · level ${tile.base} · relief ${tile.z - tile.base >= 0 ? "+" : ""}${tile.z - tile.base}`,
    `${cave.regions.indexOf(region)} ${region.name} (${region.level})`,
    cave.world.decks.has(key) ? `bridge deck above at z ${cave.world.decks.get(key)!.z}` : "",
    flags.join(" · "),
    props.length ? `near: ${props.join(", ")}` : "",
  ].filter(Boolean).join("\n");
}

// Map input: drag pans, a click without a drag looks there in 3D, the wheel zooms about the cursor.
let drag: { x: number; y: number; moved: boolean } | null = null;
/** Pointer position in map CSS pixels, from client coordinates (offsetX is unset on synthetic events). */
const local = (e: MouseEvent) => {
  const rect = mapCanvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
};
mapCanvas.addEventListener("pointerdown", (e) => {
  mapCanvas.setPointerCapture(e.pointerId);
  drag = { ...local(e), moved: false };
});
mapCanvas.addEventListener("pointermove", (e) => {
  const p = local(e);
  const at = toWorld(p.x, p.y);
  hover.textContent = describe(at.x, at.y);
  if (!drag || !e.buttons) return;
  const dx = p.x - drag.x, dy = p.y - drag.y;
  if (!drag.moved && Math.hypot(dx, dy) < 4) return;
  drag = { ...p, moved: true };
  camera.x -= dx / camera.scale;
  camera.y += dy / camera.scale;
  drawMap();
});
mapCanvas.addEventListener("pointerup", (e) => {
  if (drag && !drag.moved) {
    const p = local(e);
    const at = toWorld(p.x, p.y);
    lookAt(at.x, at.y);
  }
  drag = null;
});
mapCanvas.addEventListener("wheel", (e) => {
  e.preventDefault();
  const p = local(e);
  const before = toWorld(p.x, p.y);
  camera.scale = Math.min(8, Math.max(0.05, camera.scale * (e.deltaY > 0 ? 1 / 1.15 : 1.15)));
  const after = toWorld(p.x, p.y);
  camera.x += before.x - after.x;
  camera.y += before.y - after.y;
  drawMap();
}, { passive: false });

const typing = () => document.activeElement instanceof HTMLInputElement && document.activeElement.type === "number";
addEventListener("keydown", (e) => {
  if (typing() || walkBox.checked) return;
  if (e.key === "[") setSeed(state.seed - 1);
  else if (e.key === "]") setSeed(state.seed + 1);
});

function resizeMap(): void {
  dpr = devicePixelRatio || 1;
  mapCanvas.width = Math.max(1, Math.floor(mapWrap.clientWidth * dpr));
  mapCanvas.height = Math.max(1, Math.floor(mapWrap.clientHeight * dpr));
  drawMap();
}
new ResizeObserver(resizeMap).observe(mapWrap);

// ---------------------------------------------------------------- 3D view

let W = +state.w, H = +state.h, K = +state.k;
const game = findGame("little-fire");
const sim = new LittleFireSim({ width: W, height: H, inputMode: "pointer", ...game.data() });
const ren = new LittleFireRenderer(createCanvasBackend(view3d, { gpu3D: q.get("cpu") !== "1" }), sim);
const sizeView = () => {
  view3d.width = W;
  view3d.height = H;
  // Never more than 40% of the window, so the map keeps the room.
  view3d.style.width = `min(${W * K}px, 40vw)`;
  view3d.style.height = "auto";
  view3d.style.aspectRatio = `${W} / ${H}`;
  view3d.style.marginTop = "0";
};
sizeView();
const onViewSize = () => {
  [state.w, state.h] = sizeSelect.value.split("x");
  state.k = zoomSelect.value;
  W = +state.w;
  H = +state.h;
  K = +state.k;
  sizeView();
  ren.resize(W, H, hudFor(false));
  syncUrl();
  resizeMap();
};
sizeSelect.onchange = onViewSize;
zoomSelect.onchange = onViewSize;

/** Puts the sim in this cavern: the game's own entry path, then the explorer's cave in place of the rolled one. */
function syncSimCave(): void {
  if (!sim.cave) {
    sim.startGame("melee");
    sim.discoverCave(false);
    Object.assign(sim.hero, sim.caveEntrance);
    if (!sim.enterCave()) throw new Error("Could not enter the cavern");
  }
  sim.cave = { ...cave, index: 0, cleared: true };
  sim.enemies.length = 0;
  Object.assign(sim.hero, { hp: 999, maxHp: 999 });
  if (look) placeHero(look.x, look.y);
  else placeHero(cave.regions[0].x, cave.regions[0].origin - 40);
}

function placeHero(x: number, y: number): void {
  const live = sim.cave!;
  const tile = live.world.floor.get(caveTileKey(x, y));
  live.index = regionAt(x, y);
  live.cleared = true;
  Object.assign(sim.hero, { x, y, z: tile?.z ?? 0 });
  sim.moveTarget = null;
  if (!foesBox.checked) sim.enemies.length = 0;
  viewInfo.textContent = describe(x, y);
}

function lookAt(x: number, y: number): void {
  // A click in the rock looks from the nearest floor instead.
  if (!cave.world.floor.has(caveTileKey(x, y))) {
    let best: Tile | null = null, bestD = 60;
    for (const tile of cave.world.floor.values()) {
      const d = Math.hypot(tile.x + 6 - x, tile.y + 6 - y);
      if (d < bestD) {
        best = tile;
        bestD = d;
      }
    }
    if (best) {
      x = best.x + 6;
      y = best.y + 6;
    }
  }
  look = { x, y };
  placeHero(x, y);
  syncUrl();
  drawMap();
}

attachWindowTools(() => sim, () => ren);
bindCanvasInput(view3d, {
  getSize: () => ({ W, H }),
  isTouch: () => false,
  down: (x, y) => walkBox.checked && sim.down(x, y),
  move: (x, y) => walkBox.checked && sim.move(x, y),
  up: () => walkBox.checked && sim.up(),
  cancel: () => walkBox.checked && sim.up(),
  setKey: (code, down) => walkBox.checked && !typing() && sim.setKey(code, down),
});

// ---------------------------------------------------------------- start

build();
requestAnimationFrame(() => {
  resizeMap();
  fitView();
  const at = q.get("at")?.split(",").map(Number);
  syncSimCave();
  if (at?.length === 2 && at.every(Number.isFinite)) {
    lookAt(at[0], at[1]);
    centreOn(at[0], at[1]);
  }
  drawMap();
});

let frame = 0, drawMs = 0;
const tick = (): void => {
  if (walkBox.checked && !(window as unknown as { paused?: boolean }).paused) {
    sim.step();
    if (sim.cave) {
      if (!foesBox.checked) {
        sim.enemies.length = 0;
        sim.cave.cleared = true;
      }
      sim.hero.hp = sim.hero.maxHp;
    }
    if (frame % 6 === 0) drawMap();
  }
  const t0 = performance.now();
  ren.draw();
  drawMs += performance.now() - t0;
  if (++frame % 30 === 0) {
    ms.textContent = `caves · seed ${state.seed} · 3D draw ${(drawMs / 30).toFixed(1)}ms`;
    drawMs = 0;
  }
  requestAnimationFrame(tick);
};
requestAnimationFrame(tick);
