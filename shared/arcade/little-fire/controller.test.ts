import { expect, it } from "vitest";
import { LittleFireSim } from "./sim";

function remote() {
  return new LittleFireSim({ width: 640, height: 360, controller: "remote" });
}

function press(sim: LittleFireSim, code = "RemoteClick") {
  sim.setKey(code, true);
  sim.setKey(code, false);
}

it("uses ring clicks only for navigation in either hardware event order", () => {
  const sim = remote();
  sim.setStick(-1, 0.7);
  press(sim);
  sim.setStick(0, 0);
  expect(sim.heroClass).toBe("range");
  expect(sim.titleFocus).toBe("class");
  expect(sim.state).toBe("title");
  sim.setKey("RemoteClick", true);
  sim.setStick(1, 0);
  sim.setStick(0, 0);
  sim.setKey("RemoteClick", false);
  expect(sim.heroClass).toBe("magic");
  expect(sim.state).toBe("title");
  press(sim);
  expect(sim.state).toBe("play");
});

it("opens a camp and upgrades or tops up with the remote center button", () => {
  const sim = remote();
  sim.startGame();
  const camp = sim.npcs[0];
  Object.assign(sim.hero, { x: camp.x, y: camp.y, wood: 99 });
  press(sim);
  expect(sim.npcTrade).toBe(camp);
  press(sim);
  expect(camp.level).toBe(1);
  press(sim);
  camp.stackFuel = 1;
  sim.setStick(1, 0);
  sim.setStick(0, 0);
  expect(sim.tradeFocus).toBe("secondary");
  press(sim);
  expect(camp.stackFuel).toBeGreaterThan(1);
});

it("opens on tab navigation and returns there from the first settings row", () => {
  const sim = remote();
  sim.startGame();
  press(sim, "KeyC");
  expect(sim.sheetTabFocus).toBe(true);
  press(sim, "ArrowLeft");
  expect(sim.sheetTab).toBe("graphics");
  press(sim);
  expect(sim.sheetTabFocus).toBe(false);
  press(sim, "ArrowUp");
  expect(sim.sheetTabFocus).toBe(true);
  press(sim, "ArrowRight");
  expect(sim.sheetTab).toBe("hero");
});
