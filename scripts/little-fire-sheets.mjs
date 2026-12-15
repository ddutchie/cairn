// Orthographic inspection of the game's unposed voxel layers. Node 22.2+.
import { buildSync } from "esbuild";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const [, , directory = "tmp/little-fire-sheets", ...selection] = process.argv;
const campaign = selection.includes("--campaign");
const attract = selection.includes("--attract");
const hud = attract || selection.includes("--hud");
const heroSheets = selection.includes("--heroes");
const routine = selection.includes("--residents");
const gate = selection.includes("--gate");
const refuge = selection.includes("--refuge");
const chores = selection.includes("--chores");
const yards = selection.includes("--yards");
const portrait = selection.includes("--camp-portrait");
const closeCamps = selection.includes("--camp-trades");
const arrivals = selection.includes("--arrivals");
const camps = arrivals || portrait || closeCamps || selection.includes("--camps");
const village = camps || chores || yards || refuge || gate || routine || selection.includes("--village");
const lighting = village || heroSheets || hud || campaign || selection.includes("--lighting");
const root = fileURLToPath(new URL("../shared/arcade/", import.meta.url));
const bundle = buildSync({
  stdin: { resolveDir: root, contents: `
    ${lighting || selection.includes("--buildings") ? `
      export { fbSizeFor } from "./pixel/raster3d";
      export { drawVillage } from "./little-fire/passes/village";
      export { doorOf } from "./little-fire/systems/village";
      export { IDLE_TICKS, SCENE_TICKS } from "./little-fire/attract";
      export { LittleFireRenderer } from "./little-fire/render";
      export { LittleFireSim } from "./little-fire/sim";
      export { setupNight, Autopilot, playDay } from "./little-fire/autopilot";
      export { ACT_DAYS, FINAL_NIGHT } from "./little-fire/acts";
      export { CYCLE_FRAMES } from "./little-fire/tuning";
    ` : ""}
    ${hud ? 'export { MemBackend } from "../../scripts/arcade-play/memory-backend";' : ""}
    export { portal, yardProp, watchTower, norseRoof } from "./little-fire/passes/norse";
    export { residentsAt } from "./little-fire/systems/residents";
    export { HOUSEHOLDS } from "./little-fire/systems/residents";
    export { foeModel, HERO_SPECS, heroModel, npcModel } from "./little-fire/models";
    export { getForestMeshes, buildLogMesh, buildFirePitMesh, buildTentMesh, buildBridgeMesh } from "./little-fire/models";
    export { Framebuffer3D, makeCam3D } from "./pixel/raster3d";
    export { getFlora } from "./little-fire/flora";
    export { CharacterRigs } from "./little-fire/character-rigs";
    export { heroPreview } from "./model-viewer/little-fire-hero";
    export { ARMOR_IDS } from "./little-fire/equipment";
    export { foePreview } from "./model-viewer/little-fire-foes";
    export { FOES } from "./little-fire/foes";
    export { npcAccents } from "./model-viewer/little-fire-catalogue";
    export { FONT, ADVANCE, GLYPH_W, textWidth } from "./pixel/font";
  ` },
  alias: { "@cairn/shared": resolve(root, "..") },
  bundle: true, platform: "node", format: "esm", write: false,
});
if (hud) globalThis.nativeLockedGraphics = true;
const game = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
const { FONT, ADVANCE, GLYPH_W, textWidth } = game;

// RGB scanlines use PNG filter zero. No native image library or browser needed.
function uint(n) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(n);
  return bytes;
}
function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data]);
  return Buffer.concat([uint(data.length), body, uint(crc32(body))]);
}
function sheet(name, entries, props = false, previews = null) {
  const gutter = previews ? 114 : 84;
  const scale = 6;
  const cell = props ? 240 : 162;
  const width = gutter + cell * entries.length;
  const row = props ? 210 : 162;
  const height = 42 + row * (previews?.length ?? 2);
  const stride = width * 3 + 1;
  const pixels = Buffer.alloc(stride * height, 30);
  for (let y = 0; y < height; y++) pixels[y * stride] = 0;
  function square(x, y, size, rgb) {
    for (let j = y; j < y + size; j++) {
      const start = j * stride + 1 + x * 3;
      pixels.fill(rgb, start, start + size * 3);
    }
  }
  function label(text, center, top, color) {
    const start = center - textWidth(text, 2) / 2;
    [...text.toUpperCase()].forEach((letter, i) => {
      [...FONT[letter]].forEach((bit, k) => {
        if (bit === "1") square(start + 2 * (i * ADVANCE + k % GLYPH_W), top + 2 * Math.floor(k / GLYPH_W), 2, Buffer.from(color));
      });
    });
  }
  const rows = previews?.map(p => p.kind) ?? ["FRONT", "BACK"];
  rows.forEach((title, i) => label(title, gutter / 2, 42 + row * (i + 0.5) - 6, [235, 170, 90]));
  entries.forEach(([title, model, distance, zCenter], i) => {
    const center = gutter + cell * i + cell / 2;
    label(title, center, 20, [230, 225, 213]);
    if (props || previews) {
      for (const side of rows.keys()) {
        const fb = new game.Framebuffer3D(cell, row);
        if (previews?.[side].draw) {
          previews[side].draw(fb, model);
        } else {
          const sign = side && !previews ? -1 : 1;
          // Follow the nominal impulse, widening as the pieces separate.
          const offset = previews ? -model * 1.4 / Math.sqrt(game.FOES[rows[side]].tuning.mass) : 0;
          const cam = previews ? game.makeCam3D(
            { x: distance * 0.36, y: offset - distance, z: zCenter + distance * 0.55 },
            { x: 0, y: offset, z: zCenter }, cell, row, 48, 0.5,
          ) : game.makeCam3D(
            { x: sign * distance * 0.8, y: -sign * distance, z: zCenter + distance * 0.8 },
            { x: 0, y: 0, z: zCenter }, cell, row, 40, 0.5,
          );
          if (previews) {
            const { preview, start } = previews[side];
            fb.drawBox(cam, -250, -250, -4, 250, 250, -0.1, 43, 49, 64);
            preview.draw(fb, cam, start + model);
          } else for (const mesh of [model].flat()) fb.drawMesh(cam, mesh, 0, 0, 0);
        }
        for (let y = 0; y < row; y++) for (let x = 0; x < cell; x++) {
          const index = y * cell + x;
          if (fb.zbuf[index]) square(center - cell / 2 + x, 42 + side * row + y, 1, fb.rgba.subarray(index * 4, index * 4 + 3));
        }
      }
      return;
    }
    const { w, d, h, layers } = model;
    if (w * scale > cell || h * scale > row) throw new Error("Model exceeds sheet cell: " + title);
    for (let side = 0; side < 2; side++) {
      for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
        // Walk from the eye to the first solid voxel. Front faces negative Y.
        for (let depth = 0; depth < d; depth++) {
          const y = side ? d - depth - 1 : depth;
          const offset = (y * w + x) * 4;
          if (!layers[z][offset + 3]) continue;
          square(center + (x - w / 2) * scale, 42 + row * (side + 1) - 18 - (z + 1) * scale,
            scale, layers[z].subarray(offset, offset + 3));
          break;
        }
      }
    }
  });
  writeSheet(name, width, height, pixels);
}

function writeSheet(name, width, height, pixels) {
  const file = resolve(directory, name + ".png");
  writeFileSync(file, Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", Buffer.concat([uint(width), uint(height), Buffer.from([8, 2, 0, 0, 0])])),
    chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0)),
  ]));
  console.log(file);
}

// Staged controller checks at the logical 1080p TV size, including the real HUD.
if (hud) {
  mkdirSync(directory, { recursive: true });
  const width = 640, height = 360, stride = width * 2 * 3 + 1;
  const pixels = Buffer.alloc(stride * height * 2);
  const insets = { top: 6, bottom: 6, left: 10, right: 10, topLeft: 10, topRight: 10, bottomLeft: 10, bottomRight: 10 };
  const title = attract && new game.LittleFireSim({ width, height, hud: insets, controller: "gamepad" });
  const demo = title && new game.LittleFireRenderer(new game.MemBackend(), title);
  for (const [i, day] of [6, 9, 12, 12].entries()) {
    let renderer = demo;
    if (title) {
      const ticks = i ? game.SCENE_TICKS : game.IDLE_TICKS + 540;
      for (let t = 0; t < ticks; t++) title.step();
    } else {
      const sim = new game.LittleFireSim({ width, height, standalone: true, hud: insets, inputMode: "pointer" });
      sim.standaloneSeed = 1;
      game.setupNight(sim, ["range", "magic", "keeper", "melee"][i], day, true);
      sim.setControllerConnected(i % 2 ? "gamepad" : "remote");
      Object.assign(sim, { phase: "night", cycleTick: Math.round(game.CYCLE_FRAMES * .81),
        storyCard: null, bannerTimer: 0, calm: i === 1, cutaway: null });
      Object.assign(sim.fire, { fuel: 19, lowFuel: true, hitNotice: i === 0 ? 45 : 0 });
      if (i === 1) sim.hero.wood = 0;
      if (i === 2) sim.weather = "blizzard";
      const place = (e, x, y) => Object.assign(e, { x, y, z: sim.surfaceZ(x, y), yaw: Math.atan2(-x, -y) });
      const boss = place(sim.spawnBoss(), -30, 32);
      boss.brain.slamWindup = 15;
      if (i === 2) place(sim.spawnBoss({ allowGuardian: false }), 48, 18).brain.chargeTimer = 10;
      for (const [kind, x, y] of [["imp", -19, 13], ["brute", 30, -10], ["stalker", -47, -15]]) {
        const e = place(sim.spawnWaveEnemy(kind), x, y);
        if (kind === "imp") Object.assign(e, { windup: 6, windupMax: 12 });
      }
      sim.cutaway = null;
      if (i === 3) {
        sim.toggleSettings();
        sim.settingsFocus = sim.settingsLayout().rows.find(r => r.def.id === "vibration").index;
      }
      const backend = new game.MemBackend();
      renderer = new game.LittleFireRenderer(backend, sim);
    }
    renderer.draw();
    const rgba = renderer.surface.buf;
    for (let y = 0; y < height; y++) {
      let dst = 1 + (y + (i >> 1) * height) * stride + (i % 2) * width * 3;
      for (let x = 0; x < width; x++) {
        const src = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) pixels[dst++] = rgba[src + c];
      }
    }
  }
  writeSheet(attract ? "attract" : "hud", width * 2, height * 2, pixels);
  process.exit(0);
}

// Keep the same row and column order in the rig and gameplay sheets.
const heroes = Object.entries(game.HERO_SPECS);
const outfits = [...game.ARMOR_IDS.filter(id => id !== "hearthplate"), "hearthplate"];
if (heroSheets) {
  mkdirSync(directory, { recursive: true });
  const rigs = new game.CharacterRigs();
  for (const id of outfits) {
    sheet(id, heroes.map(([cls, spec]) => [spec.name, game.heroModel(cls, id, "standard", false)]));
  }
  for (const [name, weapon, sign, distance] of [
    ["progression", "standard", 1, 29], ["backs", "standard", -1, 29],
    ["forged", "forge", 1, 29],
  ]) {
    const rows = heroes.map(([cls, spec]) => ({
      kind: spec.name,
      draw(fb, armor) {
        const cam = game.makeCam3D(
          { x: sign * distance * 0.65, y: -sign * distance, z: 12 + distance * 0.85 },
          { x: 0, y: 0, z: 12 }, fb.w, fb.h, 40, 0.5,
        );
        fb.drawBox(cam, -400, -400, -4, 400, 400, -0.1, 43, 49, 64);
        game.heroPreview(rigs, cls, armor, weapon).draw(fb, cam, 0);
      },
    }));
    sheet(name, outfits.map(id => [id, id]), false, rows);
  }
}

// Capture the software 3D pass before the interface is composited.
if (lighting) {
  mkdirSync(directory, { recursive: true });
  const viewport = portrait ? { width: 233, height: 320 } : { width: 288, height: 162 };
  const { w: width, h: height } = game.fbSizeFor(viewport.width, viewport.height);
  const columns = heroSheets ? outfits.length : gate ? 2 : campaign || village ? 3 : 2;
  const rows = arrivals ? 9 : camps ? 6 : heroSheets ? heroes.length : campaign ? game.ACT_DAYS : 2;
  const stride = width * columns * 3 + 1;
  const pixels = Buffer.alloc(stride * height * rows);
  function capture(sim, index = -1) {
    let captured = false;
    const surface = new Proxy({
      drawRGBA(w, h, rgba) {
        if (w !== width || h !== height) throw new Error("Unexpected framebuffer size " + w + "x" + h);
        if (index < 0) return;
        captured = true;
        for (let y = 0; y < h; y++) {
          let dst = 1 + (y + Math.floor(index / columns) * h) * stride + (index % columns) * w * 3;
          for (let x = 0; x < w; x++) {
            const src = (y * w + x) * 4;
            for (let c = 0; c < 3; c++) pixels[dst++] = rgba[src + c];
          }
        }
      },
    }, { get: (obj, key) => obj[key] ?? (() => undefined) });
    const renderer = new game.LittleFireRenderer({
      createSurface: () => surface, makeImage: () => null, makeAtlas: model => ({ model }),
    }, sim);
    return (slot = index) => {
      index = slot;
      if (village && !arrivals && !portrait && !closeCamps) renderer.camZoom = camps ? 2.35 : chores ? (slot === 5 ? 1.65 : 3.7) : yards ? 4.2 : refuge ? 1.45 : gate ? (slot < 2 ? 1.65 : 1.9) : routine ? (slot < 3 ? 1 : 2.1) : 3.5;
      captured = false;
      renderer.draw();
      if (slot >= 0 && !captured) throw new Error("Missing software frame");
    };
  }
  if (heroSheets) {
    for (const [row, [cls]] of heroes.entries()) {
      const sim = new game.LittleFireSim({ width, height, standalone: true });
      sim.standaloneSeed = 1;
      sim.startGame(cls);
      sim.cycleTick = Math.round(game.CYCLE_FRAMES * 0.38);
      sim.phase = "day";
      const draw = capture(sim);
      for (const [column, armor] of outfits.entries()) {
        sim.armor = armor;
        draw(row * columns + column);
      }
    }
    writeSheet("gameplay", width * columns, height * rows, pixels);
  } else if (camps) {
    const sim = new game.LittleFireSim({ ...viewport, standalone: true });
    sim.standaloneSeed = 1;
    sim.startGame("melee");
    const sites = [...sim.npcs, sim.rimNomad];
    sim.village.burned = true;
    sites.push(sim.relocateRimNomad());
    if (arrivals) {
      sim.caveEntrance = sim.caveEntrances[0];
      for (const point of [sim.fire, sim.caveEntrance, sim.village]) {
        sites.push({ fireX: point.x, fireY: point.y });
      }
    }
    for (const [row, site] of sites.entries()) {
      sim.village.burned = row >= 5;
      sim.rimNomad = sites[row >= 5 ? 5 : 4];
      if (arrivals) {
        const draw = capture(sim);
        sim.t = sim.animT = sim.cycleTick = 1600;
        sim.phase = "day";
        for (let d = 170; d >= 14; d -= 2) {
          const x = site.fireX, y = site.fireY - d;
          Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
          sim.t += 2;
          const column = [110, 64, 14].indexOf(d);
          draw(column < 0 ? -1 : row * columns + column);
        }
        continue;
      }
      for (const column of [0, 1, 2]) {
        const night = column === 1;
        sim.phase = night ? "night" : "day";
        sim.cycleTick = sim.t = sim.animT = Math.round(game.CYCLE_FRAMES * (night ? .84 : .38));
        sim.snowCover = column === 2 ? 1 : 0;
        if (row < 4) {
          site.level = column === 2 ? site.maxLevel : column;
          site.stackFuel = night ? 10 : site.stackMax;
        }
        if (row >= 4) site.tradedToday = column === 2;
        const behind = portrait && column === 2;
        const side = Math.sign(site.x - site.fireX);
        // Approach across the fire, beside the banner and from the opposite camera angle.
        const [dx, dy] = closeCamps ? [[-12, -10], [-20, 9], [16, -15]][column] : [8, -10];
        const x = behind ? site.x + side * 16 : site.fireX + side * dx;
        const y = behind ? site.y + 15 : site.fireY + dy;
        sim.npcTrade = closeCamps && row < 4 ? site : null;
        sim.nomadTrade = closeCamps && row >= 4 ? site : null;
        Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
        const draw = capture(sim);
        draw(-1);
        draw(row * columns + column);
      }
    }
    writeSheet(arrivals ? "arrivals" : portrait ? "camp-portrait" : closeCamps ? "camp-trades" : "camps", width * columns, height * rows, pixels);
  } else if (chores) {
    const sim = new game.LittleFireSim({ width, height, standalone: true });
    sim.standaloneSeed = 1;
    sim.startGame("melee");
    const v = sim.village;
    for (const [slot, [index, tick]] of [[1, 650], [6, 700], [0, 670], [2, 1020], [2, 1480], [-1, 3400]].entries()) {
      Object.assign(sim, { cycleTick: tick, t: tick, animT: tick, phase: slot === 5 ? "dusk" : "day" });
      const spot = index < 0 ? v : game.residentsAt(v, tick, sim.villageDressing)[index];
      const x = spot.x + (index < 0 ? 0 : index === 1 ? 22 : slot === 3 ? -18 : -24), y = spot.y - (slot === 3 ? -10 : 12);
      Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
      const draw = capture(sim);
      draw(-1);
      draw(slot);
    }
    writeSheet("chores", width * columns, height * rows, pixels);
  } else if (yards) {
    const sim = new game.LittleFireSim({ width, height, standalone: true });
    sim.standaloneSeed = 1;
    sim.startGame("melee");
    Object.assign(sim, { cycleTick: 1600, phase: "day", t: 1600, animT: 1600 });
    const { props, gardens } = sim.villageDressing;
    const garden = gardens.find(g => g.cottage === 2);
    const spots = [props.find(p => p.kind === "cart"), props.find(p => p.kind === "rack"),
      { x: (garden.x0 + garden.x1) / 2, y: (garden.y0 + garden.y1) / 2 }];
    for (const [row, day] of [1, 4].entries()) {
      sim.day = day;
      if (sim.villageSystem.burnIfDue()) sim.relocateRimNomad();
      for (const [column, spot] of spots.entries()) {
        const x = spot.x + (column === 2 ? -22 : 20), y = spot.y - 9;
        Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
        const draw = capture(sim);
        draw(-1);
        draw(row * columns + column);
      }
    }
    writeSheet("yards", width * columns, height * rows, pixels);
  } else if (refuge) {
    const sim = new game.LittleFireSim({ width, height, standalone: true });
    sim.standaloneSeed = 1;
    sim.startGame("melee");
    Object.assign(sim, { state: "play", cycleTick: 500, phase: "day" });
    sim.fire.fuel = sim.fire.maxFuel;
    for (const [column, day] of [4, 5, 6].entries()) {
      sim.day = day;
      if (sim.villageSystem.burnIfDue()) sim.relocateRimNomad();
      const a = sim.village.bearing;
      for (let row = 0; row < 2; row++) {
        for (let i = 0; i < (row ? 479 : 1); i++) sim.villageSystem.step();
        const radius = 168 + column * 25;
        const x = row ? 0 : Math.cos(a) * radius + 12, y = row ? 8 : Math.sin(a) * radius;
        Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
        const draw = capture(sim);
        draw(-1);
        draw(row * columns + column);
      }
    }
    writeSheet("refuge", width * columns, height * rows, pixels);
  } else if (gate) {
    for (let i = 0; i < 4; i++) {
      const sim = new game.LittleFireSim({ width, height, standalone: true });
      sim.standaloneSeed = 1;
      sim.startGame("range");
      sim.cycleTick = sim.t = sim.animT = 1600;
      sim.phase = "day";
      sim.snowCover = i % 2;
      sim.weather = i % 2 ? "snow" : "clear";
      const v = sim.village;
      const x = i < 2 ? v.x - Math.cos(v.bearing) * 128 : v.cottages[0].x;
      const y = i < 2 ? v.y - Math.sin(v.bearing) * 128 - 24 : v.cottages[0].y - 2;
      Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
      const draw = capture(sim);
      draw(-1);
      draw(i);
    }
    writeSheet("gate", width * columns, height * rows, pixels);
  } else if (routine) {
    sheet("households", game.HOUSEHOLDS.map(({name, role, accent}, i) => [name, game.npcModel(role, accent, i)]));
    for (const [column, tick] of [1500, 3400, 4300].entries()) {
      const sim = new game.LittleFireSim({ width, height, standalone: true });
      sim.standaloneSeed = 1;
      sim.startGame("melee");
      sim.cycleTick = sim.t = sim.animT = tick;
      sim.phase = ["day", "dusk", "night"][column];
      const v = sim.village;
      const x = v.x, y = v.y - 24;
      Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
      const draw = capture(sim);
      draw(-1);
      draw(column);
      draw(3 + column);
    }
    writeSheet("residents", width * columns, height * rows, pixels);
  } else if (village) {
    for (const [column, day] of [1, 4, 7].entries()) {
      const sim = new game.LittleFireSim({ width, height, standalone: true });
      sim.standaloneSeed = 1;
      sim.startGame("melee");
      sim.day = day;
      sim.cycleTick = Math.round(game.CYCLE_FRAMES * .38);
      sim.phase = "day";
      if (sim.villageSystem.burnIfDue()) sim.relocateRimNomad();
      const v = sim.village;
      if (!v) throw Error("Missing village");
      for (let row = 0; row < 2; row++) {
        const c = row ? v.cottages[0] : v;
        const x = c.x * .74 + v.x * .26 - 6, y = c.y * .74 + v.y * .26 - 16;
        Object.assign(sim.hero, { x, y, z: sim.surfaceZ(x, y) });
        const draw = capture(sim);
        draw(-1);
        draw(row * columns + column);
      }
    }
    writeSheet("village", width * columns, height * rows, pixels);
  } else if (campaign) {
    const sim = new game.LittleFireSim({ width, height, standalone: true });
    sim.standaloneSeed = 1;
    sim.startGame("melee");
    let draw;

    const times = [0.34, 0.625, 0.81].map(t => Math.round(t * game.CYCLE_FRAMES));
    let column = 0;
    class ReviewPilot extends game.Autopilot {
      tick(state) {
        super.tick(state);
        // Drain transient queues just as the host does between frames.
        state.events.length = state.soundCues.length = 0;
        const until = (times[column] ?? Infinity) - state.cycleTick;
        if (until <= 0) {
          draw(((state.day - 1) % rows) * columns + column++);
        } else if (until <= 90 && until % 3 === 0) {
          draw(-1);
        } else if (until > 90) {
          // Do not play old deaths when rendering resumes after a long gap.
          state.deaths.length = 0;
        }
      }
    }
    const bot = new ReviewPilot();
    for (let day = 1; day <= game.FINAL_NIGHT; day++) {
      column = 0;
      draw = capture(sim);
      const weather = sim.weather;
      const report = game.playDay(sim, bot);
      console.log(day, weather, report.endState, report.kills);
      if (column !== columns || !report.survived) throw new Error("Incomplete run on day " + day);
      if (day % rows === 0) writeSheet("act-" + day / rows, width * columns, height * rows, pixels);
    }
  } else {
    for (const [index, time] of [0.38, 0.625, 0.8, 0.38].entries()) {
      const sim = new game.LittleFireSim({ width, height });
      sim.startGame("melee");
      sim.cycleTick = Math.round(game.CYCLE_FRAMES * time);
      sim.phase = index === 2 ? "night" : index === 1 ? "dusk" : "day";
      if (index === 3) {
        sim.discoverCave();
        Object.assign(sim.hero, sim.caveEntrance);
        if (!sim.enterCave()) throw new Error("Cave fixture unavailable");
      } else {
        for (const [kind, x, y] of [["brute", -40, 4], ["imp", 64, 22], ["stalker", -84, 55]]) {
          Object.assign(sim.spawnWaveEnemy(kind), { x, y, z: sim.surfaceZ(x, y), yaw: Math.atan2(-x, -y) });
        }
      }
      capture(sim, index)();
    }
    writeSheet("lighting", width * columns, height * rows, pixels);
  }
  process.exit(0);
}

if (selection.includes("--buildings")) {
  mkdirSync(directory, { recursive: true });
  const sim = new game.LittleFireSim({ width: 288, height: 162, standalone: true });
  sim.standaloneSeed = 1;
  sim.startGame("melee");
  const rows = ["standing", "burning", "remnants"].map(stage => ({
    kind: stage,
    draw(fb, c) {
      const { x, y, z } = c;
      const { nx, ny } = game.doorOf(c, sim.village);
      const d = c.variant === 3 ? 116 : 86;
      const center = z + (stage === "standing" ? d * .23 : 4);
      const cam = game.makeCam3D(
        { x: x + d * (nx - .64 * ny), y: y + d * (ny + .64 * nx), z: center + d * .4 },
        { x, y, z: center }, 240, 210, 40, .5);
      // Keep the square and its pyre outside the isolated building view.
      const village = { ...sim.village, x: x + nx * 150, y: y + ny * 150,
        bearing: Math.atan2(-ny, -nx), cottages: [c], stall: null };
      game.drawVillage({ cam, fb, cx: x, cy: y, cz: z, propR2: 42 ** 2,
        heightAt: () => z, foregroundFade: () => "show",
        sim: { village, villageStage: stage, t: 500, daylight: 1, snowCover: 0 } });
    },
  }));
  sheet("buildings", ["HALL", "SMITHY", "TIMBER YARD", "COTTAGE"].map((title, i) =>
    [title, sim.village.cottages[i]]), true, rows);
  process.exit(0);
}

if (selection.includes("--craft")) {
  mkdirSync(directory, { recursive: true });
  const rows = [false, true].map(snow => ({
    kind: snow ? "SNOW" : "CLEAR",
    draw(fb, item) {
      const { distance: d, z, mesh } = item;
      const cam = game.makeCam3D({ x: d * .55, y: d, z: z + d * .48 },
        { x: 0, y: 0, z }, 240, 210, 40, .5);
      fb.drawMesh(cam, mesh(snow), 0, 0, 0);
    },
  }));
  sheet("craft", [
    ["HALL ROOF", { distance: 108, z: 16, mesh: snow => game.norseRoof({ variant: 3 }, snow) }],
    ["LOOKOUT", { distance: 76, z: 24, mesh: game.watchTower }],
    ["HALL DOOR", { distance: 43, z: 11, mesh: () => game.portal(3) }],
    ["CASKS", { distance: 16, z: 4, mesh: snow => game.yardProp("barrel", snow) }],
    ["WOOD RACK", { distance: 23, z: 3, mesh: snow => game.yardProp("woodpile", snow) }],
  ], true, rows);
  process.exit(0);
}

const kinds = Object.keys(game.FOES);
for (const kind of selection) if (!kinds.includes(kind)) throw new Error("Choose from " + kinds.join(", "));
mkdirSync(directory, { recursive: true });
sheet("foes", (selection.length ? selection : kinds).map(k => [k, game.foeModel(k)]));
const rigs = new game.CharacterRigs();
const previews = (selection.length ? selection : kinds).map(kind => {
  const preview = game.foePreview(rigs, kind, false);
  const start = preview.moves().slice(0, -1).reduce((n, move) => n + move.ticks, 0);
  return { kind, preview, start };
});
sheet("deaths", [0, 4, 9, 15, 23, 32].map(t => ["T " + t, t, 46 + t * 2.6, 12]), false, previews);
if (!selection.length) {
  // Fixed camera distances keep before/after captures aligned.
  sheet("props", [
    ["COLD", game.buildFirePitMesh(false), 28, 3],
    ["LIT", game.buildFirePitMesh(true), 28, 3],
    ["TENT", game.buildTentMesh(), 53, 9],
    ["LOG", game.buildLogMesh(), 12, 3],
    ["BRIDGE", game.buildBridgeMesh(), 84, 9],
  ], true);
  const forest = game.getForestMeshes();
  const { body, runes, runesLit } = forest.runestoneParts;
  const trees = game.getFlora();
  sheet("trees", [
    ["BIRCH", forest.birchTrees[0], 53, 22],
    ...Object.entries(trees).map(([species, variants]) => [species, variants[0], 53, 22]),
  ], true);
  sheet("ground", [
    ["SAPLING", forest.sapling, 20, 7],
    ["ROCK", forest.rocks[0], 19, 3],
    ...forest.flowers.map((mesh, i) => [["RED", "VIOLET", "CREAM"][i], mesh, 15, 3]),
  ], true);
  sheet("forest", [
    ["STUMP", forest.stump, 15, 2.5],
    ["RUIN", forest.ruinPillar, 32, 12],
    ["CAVE", forest.cavernArch, 65, 14],
    ["READ", [body, runes], 34, 13],
    ["UNREAD", [body, runesLit], 34, 13],
  ], true);
  sheet("caves", kinds.filter(k => k !== "titan").map(k => [k, game.foeModel(k, true)]));
  sheet("heroes", Object.entries(game.HERO_SPECS).map(([k, spec]) => [spec.name, game.heroModel(k)]));
  sheet("npcs", Object.entries(game.npcAccents).map(([k, color]) => [k, game.npcModel(k, color)]));
}
