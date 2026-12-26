import { beforeEach, expect, it } from "vitest";
import { DEMO_DATA } from "../pixel/arcade-data";
import { LittleFireSim } from "./sim";

let sim: LittleFireSim;
beforeEach(() => {
  sim = new LittleFireSim({ width: 230, height: 335, projects: DEMO_DATA.projects, inputMode: "touch", edgeToEdge: true });
  sim.startGame("magic");
  Object.assign(sim, { day: 2, edgeEvent: null, rimNomad: null, enemies: [], caveEntrance: null });
  Object.assign(sim.hero, { x: 0, y: 0, wood: 0 });
  sim.fire.fuel = sim.fire.maxFuel;
  sim.npcs = sim.npcs.slice(0, 2);
  sim.npcs.forEach((n, i) => Object.assign(n, { discovered: true, level: 1, stackFuel: n.stackMax, fireX: i ? 400 : -400, fireY: 0 }));
});
const tap = (r: { x: number; y: number; w: number; h: number }) => { sim.down(r.x + r.w / 2, r.y + r.h / 2); sim.up(); };

it("says the most pressing thing first", () => {
  expect(sim.nextStep?.text).toBe("GATHER WOOD BEFORE NIGHT");
  const [camp] = sim.npcs;
  camp.stackFuel = 0;
  expect(sim.nextStep?.text).toBe(`${camp.name} NEEDS WOOD. GO WEST`);
  sim.phase = "night";
  expect(sim.nextStep?.text).toBe("KEEP THE FIRE LIT UNTIL DAWN");
  sim.fire.fuel = 5;
  expect(sim.nextStep?.text).toBe("YOUR FIRE IS LOW. CHOP A TREE");
  sim.hero.wood = 1;
  expect(sim.nextStep?.text).toBe("YOUR FIRE IS LOW. TAKE IT WOOD");
});

it("goes to the place its next step names, and to better gear", () => {
  const [camp] = sim.npcs;
  camp.stackFuel = 0;
  sim.setKey("KeyC", true);
  tap(sim.sheetLayout().next!);
  expect(sim.sheetTab).toBe("world");
  expect(sim.chosenPlace.id).toBe(camp.id);
  camp.stackFuel = camp.stackMax;
  sim.npcs.forEach(n => { n.level = n.maxLevel; });
  sim.hasForgedWeapon = true;
  sim.gearRolls.forge = { id: "forge", rarity: "rare", power: 60 };
  tap(sim.sheetLayout().hero);
  expect(sim.nextStep?.go).toEqual({ gear: "forge" });
  tap(sim.sheetLayout().next!);
  expect(sim.gearPreview).toBe("forge");
  tap(sim.sheetLayout().equip);
  expect(sim.weapon).toBe("forge");
  expect(sim.betterGear("weapon")).toBeNull();
  tap(sim.sheetLayout().back!);
  expect(sim.gearOpen).toBe(false);
});

it("keeps everything on the menu apart and on the panel, at every shape", () => {
  sim.setKey("KeyC", true);
  for (const [w, h] of [[180, 320], [230, 335], [334, 235], [320, 180], [480, 270], [230, 500]]) {
    sim.resize(w, h);
    for (const slot of [null, "weapon", "relic0"] as const) {
      tap(sim.sheetLayout().hero);
      if (slot) sim.selectGearSlot(slot);
      const { panel, hero, world, settings, slots, next, close, back, items, relicRows, equip } = sim.sheetLayout();
      const rects = [hero, world, settings, next, close, back, ...slots.map(it => it.box), ...slot ? [...items, ...relicRows, equip] : []].flatMap(r => r ? [r] : []);
      rects.forEach((a, i) => {
        expect(a.y + a.h, `${w}x${h}`).toBeLessThanOrEqual(panel.y + panel.h);
        for (const b of rects.slice(i + 1)) {
          expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${w}x${h} ${slot} ${JSON.stringify([a, b])}`).toBe(false);
        }
      });
    }
    tap(sim.sheetLayout().world!);
    const { map, rows, detail } = sim.worldLayout(), last = rows[rows.length - 1];
    expect(last.y + last.h).toBeLessThanOrEqual(detail.y);
    expect(detail.y + detail.h).toBeLessThanOrEqual(sim.sheetLayout().close.y);
    if (rows[0].y > map.y) expect(map.y + map.h).toBeLessThan(rows[0].y);
  }
});
