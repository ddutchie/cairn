import { describe, expect, it } from "vitest";
import { SureChannel } from "./link";
import { Mirror, Watcher, type Shape } from "./mirror";
import { TestNetwork } from "./test-link";

const copy = <T>(v: T): T => structuredClone(v);
const wire = (v: unknown) => v === undefined ? undefined : JSON.parse(JSON.stringify(v)) as unknown;

/** Run `change` on a watched object for `ticks`, looking every fourth, and hand back the copy and what was sent. */
function follow<T extends object>(start: T, rule: Shape, change: (of: T, tick: number) => void, ticks: number) {
  const of = start, copied = copy(start), mirror = new Mirror(() => undefined);
  const watcher = new Watcher(rule);
  const sent: string[] = [];
  for (let tick = 1; tick <= ticks; tick++) {
    change(of, tick);
    mirror.step();
    if (tick % 4) continue;
    const found = wire(watcher.look(of, tick));
    if (found === undefined) continue;
    sent.push(JSON.stringify(found));
    mirror.apply(copied, found, rule, 0);
  }
  return { of, copied, sent };
}

describe("a copy of the state", () => {
  it("follows a timer without being told each tick", () => {
    const { of, copied, sent } = follow({ cd: 0, t: 0 }, {}, (o, tick) => { o.t++; if (tick === 10) o.cd = 50; else if (o.cd > 0) o.cd--; }, 200);
    expect(copied).toEqual(of);
    expect(sent.length).toBeLessThan(6);
  });

  it("follows things that come, change and go", () => {
    const start = { foes: [{ id: 1, hp: 5, x: 0 }], seen: new Set([1]), by: new Map([["a", { n: 1 }]]), grid: [1, 2, 3], card: null as null | { title: string }, far: Infinity };
    const { of, copied } = follow(start, { keys: { foes: { list: true } } }, (o, tick) => {
      if (tick === 5) o.foes.push({ id: 2, hp: 9, x: 4 });
      if (tick === 9) { o.foes[0].hp = 2; o.seen.add(7); o.by.set("b", { n: 2 }); o.card = { title: "HI" }; }
      if (tick === 14) { o.foes.shift(); o.seen.delete(1); o.by.delete("a"); o.by.get("b")!.n = 8; o.grid[1] = 7; o.far = 3; }
      if (tick === 20) { o.card = null; o.grid.length = 2; o.far = -Infinity; }
      for (const foe of o.foes) foe.x += 0.75;
    }, 40);
    expect(copied).toEqual(of);
  });

  it("leaves out what the rule leaves out", () => {
    const { copied } = follow({ a: 1, mine: 1, born: 1 }, { keys: { mine: "skip", born: "born" } }, o => { o.a++; o.mine++; o.born++; }, 8);
    expect(copied).toEqual({ a: 9, mine: 1, born: 1 });
  });
});

describe("guaranteed messages", () => {
  it("arrive whole, once and in order over a bad connection", () => {
    const net = new TestNetwork({ delay: 150, jitter: 60, loss: 0.05, swallowed: 0.1 });
    const a = net.join("a"), b = net.join("b"), got: string[] = [];
    const out = new SureChannel((frame, sure) => a.send("b", frame, sure), () => {});
    const into = new SureChannel((frame, sure) => b.send("a", frame, sure), text => got.push(text));
    const sent = Array.from({ length: 120 }, (_, i) => `${i}:${"x".repeat(i % 40 === 7 ? 50_000 : i)}`);
    for (let frame = 0; frame < 60 * 40; frame++) {
      net.now += 1000 / 60;
      if (frame % 5 === 0 && frame / 5 < sent.length) out.send(sent[frame / 5]);
      a.receive((_, text) => out.take(text, net.now));
      b.receive((_, text) => into.take(text, net.now));
      out.step(net.now);
      into.step(net.now);
    }
    expect(got).toEqual(sent);
    expect(out.waiting(net.now)).toBe(0);
    expect(net.sent.largest).toBeLessThan(17_000);
  });
});
