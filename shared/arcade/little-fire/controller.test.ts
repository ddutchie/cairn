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
