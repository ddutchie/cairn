import { expect, it } from "vitest";
import { ArrivalCamera, arrivalWeight } from "./arrival-camera";
import { LittleFireSim } from "./sim";

function setup() {
  const s = new LittleFireSim({ width: 288, height: 162, standalone: true });
  s.standaloneSeed = 1;
  s.startGame("melee");
  const camera = new ArrivalCamera();
  const n = s.npcs.find(n => n.id === "smith")!;
  Object.assign(s.hero, { x: n.fireX, y: n.fireY - 18 });
  camera.step(s, 120, false);
  return { s, camera };
}

it("eases into the camp and out again without a hard boundary", () => {
  expect(arrivalWeight(165)).toBe(0);
  expect(arrivalWeight(110) * .18).toBeCloseTo(.05);
  expect(arrivalWeight(65) * .18).toBeCloseTo(.12);
  const { s, camera } = setup();
  expect(camera.zoom).toBeCloseTo(.18);
  expect(camera.lift).toBeLessThan(0);
  s.hero.x += 300;
  camera.step(s, 1, false);
  expect(camera.zoom).toBeGreaterThan(.15);
  camera.step(s, 120, false);
  expect(camera.zoom).toBeCloseTo(0);
});

it("widens quickly for danger and waits for a quiet second before returning", () => {
  const { s, camera } = setup();
  camera.step(s, 10, true);
  expect(camera.zoom).toBeLessThan(.005);
  s.t += 59;
  camera.step(s, 59, false);
  expect(camera.zoom).toBeCloseTo(0);
  s.t++;
  camera.step(s, 1, false);
  expect(camera.zoom).toBeGreaterThan(.005);
  s.calm = true;
  camera.step(s, 1, false);
  expect(camera.zoom).toBe(0);
  expect(camera.lift).toBe(0);
});

it("frames the hearth, the burned village and an open cave independently", () => {
  const { s, camera } = setup();
  const village = s.village!;
  village.burned = true;
  s.rimNomad = null;
  const arch = s.caveEntrances[0];
  s.caveEntrance = arch;
  s.phase = "day";
  for (const [point, zoom] of [[s.fire, .11], [village, .06], [arch, .13]] as const) {
    Object.assign(s.hero, { x: point.x, y: point.y - 14 });
    camera.step(s, 120, false);
    expect(camera.zoom).toBeCloseTo(zoom);
  }
  s.phase = "night";
  camera.step(s, 120, false);
  expect(camera.zoom).toBeCloseTo(.07);
});
