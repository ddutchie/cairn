import type { LinkWish } from "../../bridge";
import { NO_HUD } from "../../pixel/hud";
import { LittleFireSim } from "../sim";
import { Felag } from "./felag";
import { Fellowship } from "./session";
import { ROUGH } from "./test-game";
import { TestNetwork } from "./test-link";

/** Devices round a pretend matchmaker that lets everyone who looks into one match. */
export function devices(ranks: readonly number[]) {
  const net = new TestNetwork(ROUGH, 7), closed = { by: "" };
  const all = ranks.map((rank, i) => {
    const id = `p${i}`, sim = new LittleFireSim({ width: 480, height: 270, hud: NO_HUD, standalone: true });
    const wishes: LinkWish[] = [];
    let link: ReturnType<TestNetwork["join"]> | null = null;
    const device = {
      id, sim, wishes, refuse: 0, alone: false, in: false, asleep: false,
      fellowship: new Fellowship(sim, wish => {
        if (wish.do !== "send") wishes.push(wish);
        if (wish.do === "send") link?.send(wish.to, wish.text, wish.sure);
        else if (wish.do === "leave") device.go();
        else if (wish.do === "close") closed.by ||= id;
        else if (wish.do === "share") return;
        else if (device.refuse > 0) { device.refuse--; device.fellowship.hear({ type: "link", is: "refused", why: "NOT SIGNED IN" }); }
        else {
          link ??= net.join(id);
          device.in = true;
          device.fellowship.hear({ type: "link", is: "found", me: id });
          if (!device.alone) for (const other of all) if (other !== device && other.in && !other.alone) {
            other.fellowship.hear({ type: "link", is: "here", id });
            device.fellowship.hear({ type: "link", is: "here", id: other.id });
          }
        }
      }, rank, () => net.now, () => 42),
      go() {
        if (!device.in) return;
        device.in = false;
        for (const other of all) if (other !== device && other.in) other.fellowship.hear({ type: "link", is: "gone", id });
      },
      take: () => link?.receive((from, text) => device.fellowship.hear({ type: "link", is: "got", from, text })),
    };
    sim.felag = new Felag(sim, device.fellowship);
    return device;
  });
  return {
    net, all, closed,
    pass(seconds: number): void {
      for (let i = 0; i < seconds * 60; i++) {
        net.now += 1000 / 60;
        for (const device of all) if (!device.asleep) { device.take(); device.sim.step(); }
      }
    },
  };
}
