import { describe, expect, it } from "vitest";
import { createFrameProbe, HitchRecorder, type FrameWatch, type FrameWork } from "./hitch";

const still = { starts: 0, moves: 0, ends: 0, ms: 0, held: false };
const work = (over: Partial<FrameWork> = {}): FrameWork => ({ step: 1, steps: 1, draw: 3, tick: 5, late: 0, kb: 100, input: still, tags: [], context: "play", ...over });
const watch: FrameWatch = { panelOpen: false, timerMs: null };

describe("hitch recorder", () => {
  it("sets the work before a gap beside what happened during it", () => {
    const rec = new HitchRecorder();
    rec.frame(0, work(), watch);
    rec.frame(16, work({ draw: 30, tick: 32, kb: 2800, tags: ["terrain-rebuild"] }), watch);
    rec.frame(57, work({ late: 2, input: { starts: 1, moves: 2, ends: 0, ms: 3, held: true }, tags: ["cave-enter"] }), { panelOpen: true, timerMs: 38 });
    expect(rec.count).toBe(1);
    expect(rec.report(["h"])).toContain(
      "#1 t=0.1s gap=41.0 | step 1.0 (x1) draw 30.0 rest 1.0 outside 9.0 | late 2.0 timer 38.0 gpu-data 2800KB | down 1 move 2 (3.0ms), finger held, panel open | terrain-rebuild | next: cave-enter | play",
    );
  });

  it("says how often a hitch follows a finger going down", () => {
    const rec = new HitchRecorder();
    const down = work({ input: { starts: 1, moves: 0, ends: 0, ms: 0, held: true } });
    let now = 0;
    const frame = (gap: number, w = work()) => rec.frame((now += gap), w, watch);
    frame(16);
    frame(16, down);
    frame(40);
    frame(16, down);
    for (let i = 0; i < 60; i++) frame(16);
    frame(40);
    expect(rec.report([])).toContain("2 touches began, 1 followed by a hitch within 0.5s");
  });

  it("counts how steps spread over on-time frames", () => {
    const rec = new HitchRecorder();
    for (const now of [0, 17, 33, 50, 90]) rec.frame(now, work(), watch);
    expect(rec.report([])).toContain("sim steps on on-time frames: none 0, one 3, two+ 0 (plain accumulator:");
  });

  it("does not count a pause", () => {
    const rec = new HitchRecorder();
    rec.frame(0, work(), watch);
    rec.reset();
    rec.frame(60_000, work(), watch);
    expect(rec.count).toBe(0);
  });

  it("keeps the last 50 and counts the rest", () => {
    const rec = new HitchRecorder();
    for (let i = 0; i <= 60; i++) rec.frame(i * 40, work(), watch);
    const report = rec.report([]);
    expect(report).toContain("60 hitches");
    expect(report).toContain("last 50 shown");
    expect(report).not.toContain("#10 ");
    expect(report).toContain("#11 ");
    rec.clear();
    expect(rec.count).toBe(0);
  });
});

describe("frame probe", () => {
  it("tags changes once, on the frame they happen", () => {
    const sim = { state: "play", phase: "night", cave: null as object | null, enemies: [1, 2], events: ["swing", { id: 1 }], soundCues: [{ event: "step" }] };
    const ren = { fb: { gpuStatic: { version: 1 } }, caveChunks: { bakes: 0 } };
    const probe = createFrameProbe(sim, ren);
    probe.stepped();
    expect(probe.read(900)).toMatchObject({ tags: ["events: swing step"], context: "play, night, 2 foes, 900 tris" });
    sim.cave = {};
    ren.fb.gpuStatic.version = 2;
    ren.caveChunks.bakes = 72;
    expect(probe.read(900).tags).toEqual(["cave-enter", "terrain-rebuild", "cave-chunks x72"]);
    expect(probe.read(900).tags).toEqual([]);
  });

  it("times touch handlers and remembers a held finger", () => {
    let t = 0;
    const probe = createFrameProbe({}, {}, () => t);
    probe.input("down", true, () => (t += 4));
    probe.input("move", true, () => (t += 1));
    expect(probe.read(0).input).toEqual({ starts: 1, moves: 1, ends: 0, ms: 5, held: true });
    expect(probe.read(0).input).toEqual({ starts: 0, moves: 0, ends: 0, ms: 0, held: true });
  });
});
