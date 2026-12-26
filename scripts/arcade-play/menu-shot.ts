/**
 * Headless picture of A Little Fire's menu, page by page on one sheet.
 *
 *   node scripts/arcade-play/run-ts.mjs scripts/arcade-play/menu-shot.ts out.png [folded|open|card|wide] [touch|pointer|gamepad|remote]
 */
import { writeFileSync } from "node:fs";
import { MemBackend, type MemSurface } from "./memory-backend";
import { encodePng } from "./png";
import { RELIC_BY_ID, type RelicId } from "@cairn/shared/arcade/little-fire/relics";
import { LittleFireRenderer } from "@cairn/shared/arcade/little-fire/render";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import type { GearSlot, SheetTab } from "@cairn/shared/arcade/little-fire/systems/sheet";
import { generateStandaloneWorld } from "@cairn/shared/arcade/little-fire/standalone-world";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";

const SCREENS = {
  // The iPhone Duo in the A Little Fire app, folded and open.
  folded: { width: 230, height: 335, edgeToEdge: true, soundSettings: true, hud: { ...NO_HUD, top: 5, topLeft: 13, topRight: 41, bottomLeft: 12, bottomRight: 12, bottom: 6 } },
  open: { width: 334, height: 235, edgeToEdge: true, soundSettings: true, hud: { ...NO_HUD, top: 2, topLeft: 8, topRight: 8, bottomLeft: 8, bottomRight: 8, bottom: 4 } },
  // Beside Cairn's side rail, and on a Mac or a TV.
  card: { width: 233, height: 320, hud: { ...NO_HUD, top: 5, right: 30, topRight: 40 } },
  wide: { width: 480, height: 270 },
} as const;
const [out, screen = "folded", hand = "touch"] = process.argv.slice(2);
const spec = SCREENS[screen as keyof typeof SCREENS], { width, height } = spec;
if (screen === "folded" || screen === "open") (globalThis as { nativeHideGraphicsMenu?: boolean }).nativeHideGraphicsMenu = true;

const sim = new LittleFireSim({ ...spec, inputMode: hand === "touch" ? "touch" : "pointer", standalone: true, best: 540, projects: generateStandaloneWorld(3) });
sim.startGame("magic");
if (hand === "gamepad" || hand === "remote") sim.setControllerConnected(hand);
sim.day = 5;
sim.hasForgedWeapon = true;
sim.weaponSeen = true;
sim.skillsSeen = 3;
Object.assign(sim.hero, { wood: 6, hp: 82 });
sim.relics = (Object.keys(RELIC_BY_ID) as RelicId[]).slice(0, 2).map((id, i) => ({ id, level: i ? 2 : 1 }));
sim.npcs.forEach((n, i) => Object.assign(n, { level: [2, 1, 0, 1][i], stackFuel: n.stackMax * [0.8, 0.2, 0, 0.6][i], discovered: i < 3 }));
for (let i = 0; i < 5; i++) sim.step();
sim.storyCard = null;

const ren = new LittleFireRenderer(new MemBackend(), sim);
const shots: Uint8Array[] = [];
const shot = (settle = 1) => {
  for (let i = 0; i < settle; i++) { sim.t++; ren.draw(0); }
  const { buf } = (ren as unknown as { surface: MemSurface }).surface;
  shots.push(new Uint8Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer));
};
shot();
sim.setKey("KeyC", true);
const page = (tab: SheetTab, slot?: GearSlot) => {
  const { x, y, w, h } = sim.sheetLayout()[tab]!;
  sim.down(x + w / 2, y + h / 2);
  sim.up();
  if (slot) sim.selectGearSlot(slot);
};
page("hero"); shot(40);
page("hero", "weapon"); sim.selectedItem = "forge"; shot();
page("hero", "relic1"); shot();
page("world"); shot();
page("settings"); shot();

const k = 2, gap = 10, across = 3, cw = width * k, ch = height * k, tw = across * (cw + gap) - gap, th = Math.ceil(shots.length / across) * (ch + gap) - gap;
const sheet = new Uint8ClampedArray(tw * th * 4).fill(255);
shots.forEach((p, i) => {
  const ox = (i % across) * (cw + gap), oy = Math.floor(i / across) * (ch + gap);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
    const from = (Math.floor(y / k) * width + Math.floor(x / k)) * 4;
    sheet.set(p.subarray(from, from + 4), ((oy + y) * tw + ox + x) * 4);
  }
});
writeFileSync(out, encodePng(tw, th, sheet));
