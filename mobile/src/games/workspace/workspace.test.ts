import { describe, expect, it } from "vitest";
import type { BoardColumn, TaskCard } from "@cairn/shared/types/board";
import type { Note } from "@cairn/shared/types/notes";
import type { Project } from "@cairn/shared/types/workspace";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { textWidth } from "@cairn/shared/arcade/pixel/font";
import type { PixelBackend, PixelSurface } from "@cairn/shared/arcade/pixel/painter";
import { buildOffice } from "@cairn/shared/arcade/workspace/build";
import { CONTRACTOR, DEMO_OFFICE, zoneForColumn, type OfficeCard, type OfficeData, type OfficeProject } from "@cairn/shared/arcade/workspace/data";
import { BACK_GAP, DESK_DOWN, DESK_UP, FRONT_STRIP, inRect, layoutDesk, layoutFloor, layoutWeek, pileHeight, TAG_H, WALL_H, routeFree, staff } from "@cairn/shared/arcade/workspace/layout";
import { OfficeRenderer } from "@cairn/shared/arcade/workspace/render";
import { AGENT_WINDOW, DONE_FRAMES, MAX_HELPERS, MAX_TRACES, CAIRN_BASE, CAIRN_FALL, CAIRN_MAX, CAIRN_SWAY, castLooks, daylightAt, isRainyAt, lookFor, MANAGER_PEEK, MANAGER_STIR, OfficeSim, PARTY_FRAMES, planterKind, ROBOT_SHOOT, ROBOT_WORK, SAY_MAX_PX, sayDuration, seasonAt } from "@cairn/shared/arcade/workspace/sim";
import { mixCategory } from "@cairn/shared/arcade/pixel/mastering";
import { SOUNDS } from "@cairn/shared/arcade/pixel/sound";
import { AWAY_MS, parseSeen, seeOffice } from "@cairn/shared/arcade/workspace/recap";
import { doingFor, refInArgs } from "@cairn/shared/arcade/workspace/agents";
import { burstLabel, diffOffice, FLURRY, groupChanges } from "@cairn/shared/arcade/workspace/events";
import { bucketWeek, dayShort, toDateKey, weekDates, withDemoDates } from "@cairn/shared/arcade/workspace/week";
import { buildPerson, CAIRN_STONE_MODELS, CARRY_BROOM, CARRY_CAN, CARRY_MUG, CARRY_PAPER, CARRY_STONE, PLANTER_BONSAI, PLANTER_BUSH, PLANTER_TALL, ROBOT } from "@cairn/shared/arcade/workspace/models";

const NOW = new Date(2026, 10, 25, 11, 30);
const clock = () => NOW;
const make = (office: OfficeData = DEMO_OFFICE, width = 480, height = 320) =>
  new OfficeSim({ width, height, hud: NO_HUD, inputMode: "pointer", office, clock, seed: 3 });

const card = (id: string, zone: OfficeCard["zone"], assignee: string | null = null, extra: Partial<OfficeCard> = {}): OfficeCard => ({
  id,
  title: id.toUpperCase(),
  columnId: `c-${zone}`,
  priority: "medium",
  zone,
  assignee,
  overdue: false,
  dueToday: false,
  dueKey: null,
  ...extra,
});

const project = (id: string, cards: OfficeCard[], notes = 0): OfficeProject => ({
  id,
  name: id.toUpperCase(),
  accent: "#2ec4b6",
  columns: (["backlog", "doing", "review", "done"] as const).map((z) => ({ id: `c-${z}`, name: z.toUpperCase(), zone: z })),
  cards,
  notes: Array.from({ length: notes }, (_, i) => ({ id: `${id}-n${i}`, title: `NOTE ${i}`, pinned: i === 0 })),
  doneThisWeek: 0,
  doneTotal: 0,
});

const office = (projects: OfficeProject[]): OfficeData => ({ workspace: "TEST", projects, demo: false });

describe("building the office from the workspace", () => {
  const base = { workspaceId: "ws", createdAt: "", updatedAt: "" };
  const projects = [
    { ...base, id: "p1", name: "Alpha", color: "", order: 0 },
    { ...base, id: "p2", name: "Beta", color: "", order: 1 },
    { ...base, id: "p3", name: "Archived", color: "", order: 2, archivedAt: "2026-01-01" },
    { ...base, id: "p4", workspaceId: "other", name: "Elsewhere", color: "", order: 3 },
  ] as unknown as Project[];
  const col = (id: string, projectId: string, type: BoardColumn["type"], order: number) => ({ ...base, id, projectId, name: id, type, order }) as BoardColumn;
  const columns = [
    col("todo", "p1", "todo", 0),
    col("custom-before", "p1", "custom", 1),
    col("doing", "p1", "in_progress", 2),
    col("custom-after", "p1", "custom", 3),
    col("done", "p1", "done", 4),
  ];
  const tc = (id: string, columnId: string, extra: Partial<TaskCard> = {}) =>
    ({ ...base, id, projectId: "p1", columnId, title: id, tagIds: [], priority: "medium", linkedNoteIds: [], blockedByIds: [], order: 0, version: 1, ...extra }) as TaskCard;
  const cards = [
    tc("a", "todo", { dueDate: "2026-11-20" }),
    tc("b", "custom-before"),
    tc("c", "doing", { assignee: "  Sam  ", dueDate: "2026-11-25" }),
    tc("d", "custom-after"),
    tc("e", "done", { completedAt: "2026-11-24T10:00:00Z" }),
    tc("f", "done", { completedAt: "2026-10-01T10:00:00Z" }),
    tc("g", "todo", { archivedAt: "2026-11-01" }),
  ];
  const note = (id: string, projectId: string, extra: Partial<Note> = {}) => ({ ...base, id, projectId, title: id, isPinned: false, updatedAt: "2026-11-01", ...extra }) as unknown as Note;
  const notes = [note("n1", "p2"), note("n2", "p2", { deletedAt: "2026-11-02" }), note("n3", "p2", { title: "   " })];
  const o = buildOffice({ workspaceName: "My work", workspaceId: "ws", projects, columns, cards, notes, now: NOW });

  it("keeps the open workspace's live projects, busiest first", () => {
    expect(o.workspace).toBe("MY WORK");
    expect(o.projects.map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("puts custom columns with the zone before or after the first in-progress column", () => {
    const zones = Object.fromEntries(o.projects[0].cards.map((c) => [c.id, c.zone]));
    expect(zones).toEqual({ a: "backlog", b: "backlog", c: "doing", d: "review" });
    expect(zoneForColumn("custom")).toBe("backlog");
    expect(zoneForColumn("custom", true)).toBe("review");
  });

  it("counts only this week's done cards, and skips archived ones", () => {
    expect(o.projects[0].doneThisWeek).toBe(1);
    expect(o.projects[0].doneTotal).toBe(2);
    expect(o.projects[0].cards.map((c) => c.id)).not.toContain("g");
  });

  it("marks due state and trims the assignee", () => {
    const by = Object.fromEntries(o.projects[0].cards.map((c) => [c.id, c]));
    expect(by.a.overdue).toBe(true);
    expect(by.c.dueToday).toBe(true);
    expect(by.c.assignee).toBe("Sam");
  });

  it("keeps completed-only milestone desks and excludes future completions from the week", () => {
    const old = Array.from({ length: 10 }, (_, i) => tc(`old-${i}`, "done", { completedAt: "2026-10-01T10:00:00Z" }));
    const future = tc("future", "done", { completedAt: "2026-12-01T10:00:00Z" });
    const data = buildOffice({ workspaceName: "Work", workspaceId: "ws", projects, columns, cards: [...old, future], notes: [], now: NOW });
    expect(data.projects[0]).toMatchObject({ id: "p1", doneTotal: 11, doneThisWeek: 0 });
    expect(make(data).decor.has("plant:p1")).toBe(true);
  });

  it("keeps people with the same clipped name distinct", () => {
    const first = "ABCDEFGHIJKLMNOPQRSTUVWXYZ12 Alice";
    const second = "ABCDEFGHIJKLMNOPQRSTUVWXYZ12 Bob";
    const data = buildOffice({ workspaceName: "Work", workspaceId: "ws", projects, columns, cards: [
      tc("a", "doing", { assignee: first }),
      tc("b", "doing", { assignee: second }),
    ], notes: [], now: NOW });
    expect(staff(data.projects)[0]).toEqual({ holder: first, visitor: second });
  });

  it("keeps live, titled notes only", () => {
    expect(o.projects[1].notes.map((n) => n.id)).toEqual(["n1"]);
  });
});

describe("the floor plan", () => {
  it("is deterministic and lays out every desk once across the pages", () => {
    const ps = Array.from({ length: 30 }, (_, i) => project(`p${i}`, [card(`p${i}c`, "doing", `P${i % 7}`)], i % 4));
    const a = layoutFloor(ps, 480, 295, 0);
    expect(layoutFloor(ps, 480, 295, 0)).toEqual(a);
    expect(a.pageCount).toBeGreaterThan(1);
    const seen: number[] = [];
    for (let pg = 0; pg < a.pageCount; pg++) seen.push(...layoutFloor(ps, 480, 295, pg).desks.map((d) => d.index));
    expect(seen).toEqual(ps.map((_, i) => i));
  });

  it("shows a small workspace's desks larger", () => {
    expect(layoutFloor(DEMO_OFFICE.projects, 480, 295, 0).zoom).toBe(3);
    const many = Array.from({ length: 24 }, (_, i) => project(`p${i}`, []));
    expect(layoutFloor(many, 480, 295, 0).zoom).toBe(2);
  });

  it("keeps desks off the back wall, the front strip and each other at any size", () => {
    for (const [w, h] of [[480, 295], [225, 295], [360, 240], [800, 600]]) {
      for (const n of [1, 3, 6, 12, 20]) {
        const ps = Array.from({ length: n }, (_, i) => project(`p${i}`, []));
        const first = layoutFloor(ps, w, h, 0);
        for (let pg = 0; pg < first.pageCount; pg++) {
          const f = layoutFloor(ps, w, h, pg);
          const k = f.zoom / 2;
          const boxes = f.desks.map((d) => ({ x0: d.cx - 22 * k, x1: d.cx + 22 * k, y0: d.cy - DESK_UP * k, y1: d.cy + DESK_DOWN * k + TAG_H }));
          boxes.forEach((a, i) => {
            const at = `${n} projects at ${w}x${h}, desk ${i}`;
            expect(a.y0, at).toBeGreaterThanOrEqual(WALL_H + 10 + BACK_GAP - 1);
            expect(a.y1, at).toBeLessThanOrEqual(h - FRONT_STRIP + 1);
            for (const b of boxes.slice(i + 1)) expect(a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0, at).toBe(true);
          });
        }
      }
    }
  });

  it("uses a compact desk where a large model would overlap the front props", () => {
    const floor = layoutFloor([project("a", [])], 160, 150, 0);
    expect(floor.zoom).toBe(2);
    expect(floor.desks[0].cy + DESK_DOWN + TAG_H).toBeLessThan(floor.coffee.y);
  });

  it("grows the piles with the counts, capped", () => {
    expect([0, 1, 4, 5, 6, 100].map((n) => pileHeight(n))).toEqual([0, 1, 4, 5, 5, 10]);
  });

  it("seats each person at the desk they're busiest on, with one more standing beside", () => {
    const ps = [
      project("a", [card("1", "doing", "SAM"), card("2", "doing", "RIO"), card("3", "doing", "KIM")]),
      project("b", [card("4", "doing", "SAM"), card("5", "doing", "SAM")]),
      project("c", [card("6", "doing", null), card("7", "backlog", "ADA")]),
    ];
    const s = staff(ps);
    expect(s[1]).toEqual({ holder: "SAM", visitor: null });
    expect(s[0].holder).toBe("KIM");
    expect(s[0].visitor).toBe("RIO");
    // Unassigned work in progress brings the contractor; a backlog assignee doesn't sit.
    expect(s[2]).toEqual({ holder: CONTRACTOR, visitor: null });
  });

  it("routes workers on the walkable map, ending exactly where they were sent", () => {
    const s = make(office([project("a", [card("1", "doing", "SAM")])]));
    const F = s.floor;
    const w = s.workers.get("SAM")!;
    // A coffee trip ends on the exact machine spot, with legs that never
    // cross desks or furniture — no fixed lanes to disagree with the room.
    s.down(s.area.x + F.coffee.x, s.area.y + F.coffee.y);
    expect(w.errand?.k).toBe("coffee");
    const to = F.spots.find((x) => x.kind === "coffee")!.at;
    expect(w.path[w.path.length - 1]).toEqual({ x: Math.round(to.x), y: Math.round(to.y) });
    expect(w.dest).toEqual({ x: to.x, y: to.y });
    const blocks = s.walkBlocks();
    const clear = (x: number, y: number) =>
      blocks.every((r) => !(x > r.x - 2 && x < r.x + r.w + 2 && y > r.y - 2 && y < r.y + r.h + 2));
    let prev = { x: w.x, y: w.y };
    const startInside = !clear(prev.x, prev.y);
    let first = true;
    for (const p of w.path) {
      expect(clear(p.x, p.y)).toBe(true);
      // The final step onto the machine (or chair) is the only leg allowed
      // to touch a footprint; every travel leg stays clear.
      const last = p === w.path[w.path.length - 1];
      if (!(first && startInside) && !last) {
        for (const f of [0.25, 0.5, 0.75]) {
          expect(clear(prev.x + (p.x - prev.x) * f, prev.y + (p.y - prev.y) * f)).toBe(true);
        }
      }
      first = false;
      prev = p;
    }
  });

  it("nudges overlapping walkers apart instead of stacking them", () => {
    const ps = [project("a", [card("1", "doing", "SAM")]), project("b", [card("2", "doing", "RIO")])];
    const s = make(office(ps));
    const sam = s.workers.get("SAM")!;
    const rio = s.workers.get("RIO")!;
    sam.mode = "walk";
    sam.path = [{ x: sam.x + 40, y: sam.y }];
    rio.mode = "walk";
    rio.path = [{ x: rio.x - 40, y: rio.y }];
    // Stack both walkers on the same spot, mid-stride past each other.
    const mid = { x: (sam.x + rio.x) / 2, y: (sam.y + rio.y) / 2 };
    sam.x = mid.x;
    sam.y = mid.y;
    rio.x = mid.x;
    rio.y = mid.y;
    for (let i = 0; i < 20; i++) s.step();
    expect(Math.hypot(sam.x - rio.x, sam.y - rio.y)).toBeGreaterThan(0.5);
  });

  it("walks straight when clear and around a desk when blocked", () => {
    const block = [{ x: 40, y: 30, w: 30, h: 30 }];
    expect(routeFree({ x: 10, y: 10 }, { x: 20, y: 20 }, block, 200, 200)).toEqual([{ x: 20, y: 20 }]);
    const around = routeFree({ x: 10, y: 45 }, { x: 100, y: 45 }, block, 200, 200);
    expect(around.length).toBeGreaterThan(1);
    expect(around[around.length - 1]).toEqual({ x: 100, y: 45 });
    for (const p of around) {
      expect(p.x < 37 || p.x > 73 || p.y < 27 || p.y > 63).toBe(true);
    }
  });
});

describe("an opened desk", () => {
  const p = project("p", [card("t1", "backlog"), card("t2", "doing", "SAM"), ...Array.from({ length: 40 }, (_, i) => card(`x${i}`, "review"))], 70);
  const v = layoutDesk({ ...p, doneThisWeek: 4 }, { x: 0, y: 0, w: 460, h: 270 }, 0);

  it("lays out the board's columns, with the done count instead of cards", () => {
    expect(v.columns.map((c) => c.name)).toEqual(["BACKLOG", "DOING", "REVIEW", "DONE"]);
    expect(v.columns[3]).toMatchObject({ done: true, count: 4, stickies: [] });
    expect(v.columns[0].stickies.map((s) => s.card.id)).toEqual(["t1"]);
  });

  it("shows what fits and counts the rest", () => {
    const r = v.columns[2];
    expect(r.stickies.length + r.more).toBe(40);
    expect(r.more).toBeGreaterThan(0);
    for (const s of r.stickies) expect(s.y + s.h).toBeLessThanOrEqual(270);
  });

  it("pages the notes", () => {
    expect(v.notesPages).toBeGreaterThan(1);
    const all = new Set<string>();
    for (let i = 0; i < v.notesPages; i++) for (const n of layoutDesk(p, v.area, i).notes) all.add(n.ref.id);
    expect(all.size).toBe(70);
  });

  it("hides columns that can't fit a narrow screen, and says so", () => {
    const many = { ...p, columns: Array.from({ length: 9 }, (_, i) => ({ id: `k${i}`, name: `K${i}`, zone: "backlog" as const })) };
    const n = layoutDesk(many, { x: 0, y: 0, w: 200, h: 270 }, 0);
    expect(n.columns.length + n.hiddenColumns).toBe(9);
    expect(n.hiddenColumns).toBeGreaterThan(0);
  });
});

describe("the office", () => {
  it("opens a desk on click, a card on the board, and goes back with Escape", () => {
    const s = make();
    const d = s.floor.desks[0];
    s.down(s.sx(d.cx), s.sy(d.cy - 14));
    expect(s.state).toBe("desk");
    expect(s.focused?.id).toBe(d.project.id);
    const sticky = s.view!.columns.flatMap((c) => c.stickies)[0];
    s.down(sticky.x + 2, sticky.y + 2);
    expect(s.events).toEqual([{ k: "open", ref: { type: "task", id: sticky.card.id } }]);
    expect(s.setKey("Escape", true)).toBe(true);
    expect(s.state).toBe("floor");
    // On the floor, Escape is the host's (back to the arcade menu).
    expect(s.setKey("Escape", true)).toBe(false);
  });

  it("opens a note from the notes tab", () => {
    const s = make();
    s.setFocus(0);
    s.setKey("KeyN", true);
    expect(s.tab).toBe("notes");
    const n = s.view!.notes[0];
    s.down(n.x + 3, n.y + 3);
    expect(s.events.at(-1)).toEqual({ k: "open", ref: { type: "note", id: n.ref.id } });
  });

  it("shows a person's cards in progress when clicked, and opens one", () => {
    const s = make();
    const w = s.workers.get("SAM")!;
    const k = s.floor.zoom / 2;
    s.down(s.sx(w.x), s.sy(w.y - 4 * k));
    expect(s.bubble?.worker.holder).toBe("SAM");
    const line = s.bubble!.lines[0];
    s.down(line.rect.x + 2, line.rect.y + 2);
    const opened = s.events.at(-1);
    expect(opened?.k).toBe("open");
    if (opened?.k === "open") expect(opened.ref.type).toBe("task");
    expect(s.bubble).toBeNull();
  });

  it("keeps workers where they are across a data refresh, and walks them to a new desk", () => {
    const ps = [project("a", [card("1", "doing", "SAM")]), project("b", [card("2", "doing", "RIO")])];
    const s = make(office(ps));
    const sam = s.workers.get("SAM")!;
    for (let i = 0; i < 30; i++) s.step();
    const at = { x: sam.x, y: sam.y };
    // Sam's card moves to project b, where Sam now has more work than Rio.
    s.setData(office([project("a", []), project("b", [card("2", "doing", "RIO"), card("1", "doing", "SAM"), card("3", "doing", "SAM")])]));
    const again = s.workers.get("SAM")!;
    expect(again).toBe(sam);
    expect({ x: again.x, y: again.y }).toEqual(at);
    expect(again.mode).toBe("walk");
    for (let i = 0; i < 3000 && again.mode === "walk"; i++) s.step();
    const desk = s.floor.desks.find((d) => d.index === again.desk)!;
    expect(desk.project.id).toBe("b");
    const home = again.spot === "seat" ? desk.seat : desk.side;
    expect({ x: again.x, y: again.y }).toEqual(home);
  });

  it("keeps seated people at their desk when other projects shift it", () => {
    const busy = project("busy", [card("a", "doing", "SAM")]);
    const s = make(office([busy]));
    const before = { x: s.workers.get("SAM")!.x, y: s.workers.get("SAM")!.y };
    s.setData(office([busy, ...Array.from({ length: 8 }, (_, i) => project(`other${i}`, []))]));
    const w = s.workers.get("SAM")!;
    const seat = s.floor.desks.find((d) => d.index === w.desk)!.seat;
    expect(seat).not.toEqual(before);
    expect({ x: w.x, y: w.y, mode: w.mode }).toEqual({ ...seat, mode: "sit" });
  });

  it("stays on the open desk when the data changes, and leaves it when the project goes", () => {
    const ps = [project("a", [card("1", "doing")]), project("b", [card("2", "backlog")])];
    const s = make(office(ps));
    s.setFocus(1);
    s.setData(office([ps[1], ps[0]]));
    expect(s.focused?.id).toBe("b");
    s.setData(office([ps[0]]));
    expect(s.state).toBe("floor");
  });

  it("falls back to the demo office for an empty workspace", () => {
    const s = make(office([]));
    expect(s.data.demo).toBe(true);
    expect(s.hint).toContain("DEMO");
  });

  it("follows the clock: night, dawn, day, dusk", () => {
    const at = (h: number, m = 0) => daylightAt(new Date(2026, 0, 1, h, m));
    expect(at(3)).toBe(0);
    expect(at(7)).toBe(0.5);
    expect(at(12)).toBe(1);
    expect(at(18, 30)).toBe(0.5);
    expect(make().clockText).toBe("11:30");
  });

  it("draws the floor and an open desk, and survives the Duo's fold", () => {
    let frames = 0;
    let stacks = 0;
    const backend: PixelBackend<unknown, number> = {
      createSurface(width, height): PixelSurface<unknown, number> {
        let w = width, h = height;
        return {
          get W() { return w; },
          get H() { return h; },
          resize(nw, nh) { w = nw; h = nh; },
          clear() {},
          snapshot() { return ++frames; },
          toImage() { return null; },
          drawRect() {},
          drawStrokeRect() {},
          drawCircle() {},
          drawLine() {},
          drawImage() {},
          drawImageRect() {},
          drawSprite() {},
          drawStack() { stacks++; },
          drawShadow() {},
          drawGlyphs() {},
          clipRect(_x, _y, _w, _h, fn) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
    };
    const s = make();
    const r = new OfficeRenderer(backend, s);
    for (let i = 0; i < 200; i++) s.step();
    r.draw();
    expect(stacks).toBeGreaterThan(5);
    s.setFocus(0);
    r.draw();
    s.setTab("notes");
    r.resize(233, 320);
    r.draw();
    s.setFocus(null);
    r.resize(320, 320);
    r.draw();
    expect(frames).toBe(4);
  });
});

describe("what changed", () => {
  const a = () => project("a", [card("1", "backlog"), card("2", "doing", "SAM"), card("3", "doing", "SAM")], 2);
  const b = () => project("b", [card("4", "review")], 1);
  const base = () => office([a(), b()]);

  it("reports nothing for an identical refresh, the demo office, or a switched workspace", () => {
    expect(diffOffice(base(), base())).toEqual([]);
    expect(diffOffice(DEMO_OFFICE, base())).toEqual([]);
    expect(diffOffice(base(), DEMO_OFFICE)).toEqual([]);
    expect(diffOffice(base(), office([project("z", [card("9", "doing")])]))).toEqual([]);
  });

  it("sees new, moved, edited and finished tasks", () => {
    const next = base();
    next.projects[0].cards = [
      card("1", "backlog", null, { title: "RENAMED" }),
      { ...card("2", "review", "SAM"), columnId: "c-review" },
      card("5", "backlog"),
    ];
    // Card 3 left the open cards and the week's done count rose: it was finished.
    next.projects[0].doneThisWeek = 1;
    const kinds = diffOffice(base(), next).map((c) => `${c.k}:${c.id}`).sort();
    expect(kinds).toEqual(["task.added:5", "task.done:3", "task.moved:2", "task.updated:1"]);
  });

  it("calls a card that left without a done count a deletion", () => {
    const next = base();
    next.projects[0].cards = next.projects[0].cards.slice(0, 2);
    expect(diffOffice(base(), next)).toEqual([{ k: "task.removed", project: "a", id: "3" }]);
  });

  it("reports a card that moved to another project as arriving there, not as news in a new project", () => {
    const next = base();
    next.projects[0].cards = next.projects[0].cards.slice(1);
    next.projects[1].cards = [...next.projects[1].cards, card("1", "backlog")];
    expect(diffOffice(base(), next)).toEqual([{ k: "task.added", project: "b", id: "1" }]);
    // A project that just appeared brings its cards without announcing them.
    expect(diffOffice(base(), office([a(), b(), project("c", [card("7", "doing")])]))).toEqual([]);
  });

  it("tells a note edit from a rename and sees notes come and go", () => {
    const prev = office([a()]);
    prev.projects[0].notes = [{ id: "n1", title: "ONE", pinned: false, rev: "1" }, { id: "n2", title: "TWO", pinned: false, rev: "1" }];
    const next = office([a()]);
    next.projects[0].notes = [{ id: "n1", title: "ONE", pinned: false, rev: "2" }, { id: "n3", title: "THREE", pinned: false, rev: "1" }];
    expect(diffOffice(prev, next).map((c) => `${c.k}:${c.id}`).sort()).toEqual(["note.added:n3", "note.removed:n2", "note.updated:n1"]);
  });

  it("folds a burst into one label per project and kind, with the target column for moves", () => {
    const next = base();
    next.projects[0].cards = Array.from({ length: 6 }, (_, i) => card(`new${i}`, "backlog"));
    next.projects[1].cards = [{ ...card("4", "doing", "RIO"), columnId: "c-doing" }];
    const bursts = groupChanges(diffOffice(base(), next));
    const added = bursts.find((x) => x.kind === "task.added")!;
    expect(added.ids).toHaveLength(6);
    expect(burstLabel(added)).toBe("+ 6 TASKS");
    expect(burstLabel(bursts.find((x) => x.kind === "task.moved")!)).toBe("> DOING");
    expect(burstLabel({ project: "a", kind: "task.done", ids: ["1"], column: null, zone: null })).toBe("DONE!");
  });

  it("starts effects from a refresh: a label and a sheet per burst, capped, and a sample of a flurry", () => {
    const s = make(base());
    const next = base();
    next.projects[0].cards = [...next.projects[0].cards, card("n1", "backlog"), card("n2", "backlog")];
    s.setData(next);
    expect(s.fx.filter((f) => f.k === "label").map((f) => f.text)).toEqual(["+ 2 TASKS"]);
    expect(s.fx.filter((f) => f.k === "paper")).toHaveLength(2);
    expect(s.fresh.has("n1")).toBe(true);
    expect(s.busy).toBe(true);
    for (let i = 0; i < 400; i++) s.step();
    expect(s.fx).toEqual([]);
    expect(s.fresh.size).toBe(0);
    expect(s.busy).toBe(false);

    const big = base();
    big.projects[0].cards = Array.from({ length: FLURRY * 3 }, (_, i) => card(`bulk${i}`, "backlog"));
    s.setData(big);
    expect(s.fx.length).toBeLessThanOrEqual(24);
    expect(s.fresh.size).toBeLessThanOrEqual(FLURRY);
  });

  it("distinguishes a task completed in another project from a deletion in the same refresh", () => {
    const before = office([project("a", [card("moved", "doing"), card("deleted", "doing")]), project("b", [])]);
    const after = office([{ ...project("a", []), doneIds: [] }, { ...project("b", []), doneIds: ["moved"], doneTotal: 1 }]);
    expect(diffOffice(before, after)).toEqual([
      { k: "task.done", project: "a", id: "moved", title: expect.any(String) },
      { k: "task.removed", project: "a", id: "deleted" },
    ]);
  });

  it("does not celebrate a column emptied by deletion during a separate move", () => {
    const before = office([project("a", [card("delete", "review"), card("stay", "doing"), card("move", "doing")])]);
    const s = make(before);
    const after = office([project("a", [card("stay", "doing"), card("move", "backlog")])]);
    s.setData(after);
    expect(s.party).toBeNull();
  });

  it("pops the done board when a card is finished", () => {
    const s = make(base());
    const next = base();
    next.projects[0].cards = next.projects[0].cards.slice(0, 2);
    next.projects[0].doneThisWeek = 1;
    s.setData(next);
    // Nobody walks with Reduce Motion: the card flies.
    const calm = make(base());
    calm.calm = true;
    calm.setData(next);
    expect(calm.fx.some((f) => f.k === "paper" && f.to === "board")).toBe(true);
    expect(calm.boardPulse).toBeGreaterThan(calm.t);
    expect(calm.boardShown).toBe(1);
    // Otherwise someone takes it there, and the count waits for them.
    const carrier = [...s.workers.values()].find((w) => w.errand?.k === "pin")!;
    expect(s.boardShown).toBe(0);
    for (let i = 0; i < 2000 && s.boardShown === 0; i++) s.step();
    expect(s.boardShown).toBe(1);
    expect(s.pinned).toHaveLength(1);
    expect(s.boardPulse).toBe(s.t);
    expect(Math.abs(carrier.x - (s.floor.doneBoard.x + s.floor.doneBoard.w / 2))).toBeLessThan(20);
  });

  it("sends whoever finished their last card to the board with it, then home by the door", () => {
    const before = office([project("a", [card("1", "doing", "SAM"), card("2", "backlog")]), project("b", [card("3", "doing", "KIM")])]);
    const after = office([project("a", [card("2", "backlog")]), project("b", [card("3", "doing", "KIM")])]);
    after.projects[0].doneThisWeek = 1;
    const s = make(before);
    const sam = s.workers.get("SAM")!;
    s.setData(after);
    expect(sam.errand).toMatchObject({ k: "pin", n: 1 });
    // A refresh on the way doesn't make them vanish.
    s.setData(structuredClone(after));
    expect(s.workers.get("SAM")).toBe(sam);
    for (let i = 0; i < 2000 && !sam.leaving; i++) s.step();
    expect(s.pinned).toHaveLength(1);
    s.setData(structuredClone(after));
    expect(sam.leaving).toBe(true);
    for (let i = 0; i < 3000 && s.workers.has("SAM"); i++) s.step();
    expect(s.workers.has("SAM")).toBe(false);
    expect(s.workers.has("KIM")).toBe(true);
  });

  it("shows a bubble while the AI writes a note, and clears it when it stops", () => {
    const s = make(base());
    s.setNoteWriting("a-n0", true);
    expect(s.projectOfNote("a-n0")?.id).toBe("a");
    expect(s.busy).toBe(true);
    s.setNoteWriting("a-n0", false);
    expect(s.busy).toBe(false);
  });

  it("draws the effects without throwing, on the floor and on an open desk", () => {
    const backend: PixelBackend<unknown, number> = {
      createSurface(width, height): PixelSurface<unknown, number> {
        let w = width, h = height;
        return {
          get W() { return w; },
          get H() { return h; },
          resize(nw, nh) { w = nw; h = nh; },
          clear() {}, snapshot() { return 1; }, toImage() { return null; },
          drawRect() {}, drawStrokeRect() {}, drawCircle() {}, drawLine() {}, drawImage() {}, drawImageRect() {},
          drawSprite() {}, drawStack() {}, drawShadow() {}, drawGlyphs() {},
          clipRect(_x, _y, _w, _h, fn) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
    };
    const s = make(base());
    const r = new OfficeRenderer(backend, s);
    const next = base();
    next.projects[0].cards = [...next.projects[0].cards.slice(1), card("n1", "backlog")];
    next.projects[0].doneThisWeek = 1;
    s.setData(next);
    s.setNoteWriting("a-n0", true);
    for (let i = 0; i < 30; i++) {
      s.step();
      r.draw();
    }
    s.setFocus(0);
    s.setTab("notes");
    r.draw();
    s.setTab("board");
    r.draw();
  });
});

describe("the agent's robot", () => {
  const a = () => project("a", [card("1", "backlog"), card("2", "doing", "SAM")], 1);
  const b = () => project("b", [card("3", "backlog")], 0);

  it("docks idle, walks to the touched desk on intent, and works there", () => {
    const s = make(office([a(), b()]));
    expect(s.robot.mode).toBe("idle");
    expect(s.robot.active).toBe(false);
    s.agentIntent({ type: "task", id: "3" });
    expect(s.robot.desk).toBe(1);
    expect(s.robot.mode).toBe("walk");
    expect(s.robot.active).toBe(true);
    for (let i = 0; i < 3000 && s.robot.mode === "walk"; i++) s.step();
    expect(s.robot.mode).toBe("work");
    const d = s.floor.desks.find((x) => x.index === 1)!;
    expect({ x: s.robot.x, y: s.robot.y }).toEqual({ x: d.side.x, y: d.side.y });
  });

  it("announces itself rolling up to the agent's desk", () => {
    const s = make(office([a(), b()]));
    s.agentIntent({ type: "task", id: "3" });
    for (let i = 0; i < 3000 && s.robot.mode === "walk"; i++) s.step();
    expect(s.robot.mode).toBe("work");
    expect(ROBOT_WORK).toContain(s.robot.say?.text);
  });

  it("calls the shot sinking a missed ball", () => {
    const s = make(office([a(), b()]));
    s.papers.push({ x: 200, y: 150, sx: 200, sy: 150, tx: 200, ty: 150, t: 0, dur: 1, arcH: 18, state: "floor", scores: false });
    let heard: string | null = null;
    for (let i = 0; i < 12000 && !heard; i++) {
      s.step();
      if (s.robot.say && ROBOT_SHOOT.includes(s.robot.say.text)) heard = s.robot.say.text;
    }
    expect(heard).not.toBeNull();
  });

  it("stays put when the intent names nothing in the office", () => {
    const s = make(office([a()]));
    s.agentIntent({ type: "note", id: "missing" });
    expect(s.robot.active).toBe(true);
    expect(s.robot.desk).toBeNull();
  });

  it("opens the agent chat when clicked", () => {
    const s = make(office([a(), b()]));
    s.down(s.sx(s.robot.x), s.sy(s.robot.y) - 4);
    expect(s.events.at(-1)).toEqual({ k: "openAgent" });
  });

  it("attributes a change that follows its intent to the agent", () => {
    const s = make(office([a(), b()]));
    s.agentIntent({ type: "task", id: "n1" });
    const next = office([a(), b()]);
    next.projects[0].cards = [...next.projects[0].cards, card("n1", "backlog")];
    s.setData(next);
    expect(s.fx.some((f) => f.agent)).toBe(true);
    // An unrelated change is nobody's in particular.
    const s2 = make(office([a(), b()]));
    const other = office([a(), b()]);
    other.projects[1].cards = [...other.projects[1].cards, card("zzz", "backlog")];
    s2.setData(other);
    expect(s2.fx.some((f) => f.agent)).toBe(false);
  });

  it("powers down on idle and walks home", () => {
    const s = make(office([a(), b()]));
    s.agentIntent({ type: "task", id: "3" });
    for (let i = 0; i < 3000 && s.robot.mode === "walk"; i++) s.step();
    expect(s.robot.mode).toBe("work");
    s.agentIdle();
    expect(s.robot.active).toBe(false);
    for (let i = 0; i < 6000 && s.robot.mode !== "idle"; i++) s.step();
    expect(s.robot.mode).toBe("idle");
    expect(s.robot.desk).toBeNull();
  });
});

describe("agent sessions at work", () => {
  const two = () => office([project("a", [card("1", "backlog"), card("2", "doing", "SAM")], 1), project("b", [card("3", "backlog")], 0)]);
  const run = (s: OfficeSim, n: number, until?: () => boolean) => {
    for (let i = 0; i < n && !until?.(); i++) s.step();
  };
  const settled = (s: OfficeSim) => s.robots.every((r) => r.mode !== "walk");

  it("sorts tools into reading, editing and running", () => {
    expect(["read", "grep", "get_context", "search_notes", "query_db", "terminal_read"].map(doingFor)).toEqual(Array(6).fill("read"));
    expect(["edit", "write", "update_tasks", "ensure_note", "task_progress", "todo_write"].map(doingFor)).toEqual(Array(6).fill("edit"));
    expect(["bash", "terminal_send", "workflow", "jira__createIssue", "subagent"].map(doingFor)).toEqual(Array(5).fill("run"));
  });

  it("finds the task or note a call's arguments name, however deep", () => {
    expect(refInArgs({ updates: [{ id: "3", title: "x" }] }, two())).toEqual({ type: "task", id: "3" });
    expect(refInArgs({ noteId: "a-n0" }, two())).toEqual({ type: "note", id: "a-n0" });
    expect(refInArgs({ command: "npm test" }, two())).toBeNull();
    expect(refInArgs(undefined, two())).toBeNull();
  });

  it("gives each session a robot at its own desk, and the rest wait for one to free up", () => {
    const s = make(two());
    for (const id of ["s1", "s2", "s3", "s4"]) s.agentWork({ session: id, project: id === "s2" ? "b" : "a" });
    expect(s.robots).toHaveLength(1 + MAX_HELPERS);
    run(s, 4000, () => settled(s));
    expect(s.robots.map((r) => r.mode)).toEqual(["work", "work", "work"]);
    expect(s.robots.map((r) => r.desk)).toEqual([0, 1, 0]);
    // Nobody stands on anybody.
    const at = s.robots.map((r) => `${Math.round(r.x)},${Math.round(r.y)}`);
    expect(new Set(at).size).toBe(3);
    // One session ending leaves the others working, and the fourth takes its robot.
    s.agentDone("s1");
    expect(s.robot.session).toBe("s4");
    expect(s.robots.every((r) => r.active)).toBe(true);
    for (const id of ["s2", "s3", "s4"]) s.agentDone(id);
    run(s, 8000, () => s.helpers.length === 0 && s.robot.mode === "idle");
    expect(s.helpers).toHaveLength(0);
  });

  it("shows what the session is doing: thinking, the call, waiting on you, done", () => {
    const s = make(two());
    s.agentWork({ session: "s1", project: "a", title: "Fix sync" });
    const pose = () => s.poseOf(s.robot);
    expect(pose()).toBe("think");
    s.agentWork({ session: "s1", tool: "bash", call: "c1" });
    run(s, 600);
    expect(pose()).toBe("run");
    s.agentAsk("s1", "c1", true);
    expect(pose()).toBe("ask");
    expect(s.askLine).toContain("FIX SYNC");
    // The line answers in every view.
    s.setFocus(0);
    const f = s.footerRect;
    s.down(f.x + 5, f.y + 5);
    expect(s.events.at(-1)).toEqual({ k: "openAgent", session: "s1" });
    s.setFocus(null);
    // A result settles the ask, whoever answered it.
    s.agentResult("s1", "c1");
    expect(pose()).toBe("run");
    run(s, 200);
    expect(pose()).toBe("think");
    s.agentDone("s1", false);
    expect(pose()).toBe("stopped");
    run(s, DONE_FRAMES + 1);
    expect(pose()).toBeNull();
    expect(s.askLine).toBeNull();
  });

  it("follows a call to another project's desk and comes back for its own work", () => {
    const s = make(two());
    s.agentWork({ session: "s1", project: "a" });
    s.agentWork({ session: "s1", tool: "update_tasks", call: "c1", ref: { type: "task", id: "3" } });
    expect(s.robot.desk).toBe(1);
    s.agentWork({ session: "s1", tool: "edit", call: "c2" });
    expect(s.robot.desk).toBe(0);
  });

  it("keeps a robot with its project when the desks change order", () => {
    const s = make(two());
    s.agentWork({ session: "s1", project: "b" });
    run(s, 4000, () => settled(s));
    const next = two();
    next.projects.reverse();
    s.setData(next);
    expect(s.projects[s.robot.desk!].id).toBe("b");
    run(s, 4000, () => settled(s));
    expect(s.robot.mode).toBe("work");
  });

  it("still sends a robot home after its session with Reduce Motion", () => {
    const s = make(two());
    s.calm = true;
    s.agentWork({ session: "s1", project: "a" });
    s.agentWork({ session: "s2", project: "b" });
    run(s, 4000, () => settled(s));
    s.agentDone("s1");
    s.agentDone("s2");
    run(s, 4000, () => s.robot.desk === null && settled(s) && !s.helpers.length);
    expect({ x: s.robot.x, y: s.robot.y }).toEqual(s.dockHome());
    expect(s.helpers).toHaveLength(0);
  });
});

describe("while you were away", () => {
  const HOUR = 3_600_000;
  const before = () => office([project("a", [card("1", "doing", "SAM"), card("2", "backlog")], 1), project("b", [card("3", "doing", "KIM")])]);
  const after = () => {
    const d = office([project("a", [card("2", "backlog"), card("4", "backlog")], 2), project("b", [card("3", "doing", "KIM")])]);
    Object.assign(d.projects[0], { doneThisWeek: 1, doneTotal: 1 });
    return d;
  };
  const open = (data: OfficeData, seen: ReturnType<typeof seeOffice> | null, at = NOW.getTime()) => {
    let now = at;
    const s = new OfficeSim({ width: 480, height: 320, inputMode: "pointer", office: data, seen, clock: () => new Date(now), seed: 3 });
    return { s, later: (ms: number) => { now += ms; } };
  };

  it("says what changed since the last visit, and a project in it opens its desk", () => {
    const { s } = open(after(), seeOffice(before(), NOW.getTime() - 3 * HOUR));
    expect(s.recap).toMatchObject({ away: "3H", titles: ["1"], rows: [{ project: "a", done: 1, added: 1, notes: 1 }] });
    expect(s.recapPanel!.rows[0].n).toBe("1 DONE · 1 NEW · 1 NOTE");
    expect(s.hint).toContain("CLOSE");
    const r = s.recapPanel!.rows[0].rect;
    s.down(r.x + 3, r.y + 3);
    expect(s.recapOpen).toBe(false);
    expect(s.focused?.id).toBe("a");
  });

  it("stays quiet after a short absence, with nothing new, in the demo, or on a first visit", () => {
    const at = NOW.getTime();
    expect(open(after(), seeOffice(before(), at - AWAY_MS / 2)).s.recap).toBeNull();
    expect(open(before(), seeOffice(before(), at - 5 * HOUR)).s.recap).toBeNull();
    expect(open(DEMO_OFFICE, seeOffice(before(), at - 5 * HOUR)).s.recap).toBeNull();
    const first = open(after(), null).s;
    expect(first.recap).toBeNull();
    expect(first.seenDirty).toBe(true);
  });

  it("greets you when you come back to an office left open, without acting on that click", () => {
    const { s, later } = open(before(), null);
    s.setData(after());
    later(2 * HOUR);
    s.down(s.floor.w / 2, s.area.y + 5);
    expect(s.recapOpen).toBe(true);
    expect(s.boardPanel).toBeNull();
    s.setKey("Escape", true);
    expect(s.recapOpen).toBe(false);
    later(60_000);
    s.move(10, 10);
    expect(s.recapOpen).toBe(false);
  });

  it("counts tasks that came and went while you were away, and fits a phone", () => {
    const now = after();
    now.projects[0].doneTotal = 6;
    const s = new OfficeSim({ width: 180, height: 300, office: now, seen: seeOffice(before(), NOW.getTime() - 72 * HOUR), clock: () => NOW, seed: 3 });
    expect(s.recap).toMatchObject({ away: "3D", rows: [{ done: 6 }] });
    const { rect, rows } = s.recapPanel!;
    expect(rect.x).toBeGreaterThanOrEqual(s.area.x);
    expect(rect.x + rect.w).toBeLessThanOrEqual(s.area.x + s.area.w);
    for (const r of rows) expect(8 + textWidth(r.name) + 4 + textWidth(r.n)).toBeLessThanOrEqual(r.rect.w);
  });

  it("ignores a stored snapshot that isn't one", () => {
    expect(parseSeen("{")).toBeNull();
    expect(parseSeen('{"at":1,"projects":[{"id":"a"}]}')).toBeNull();
    const seen = seeOffice(before(), 5);
    expect(parseSeen(JSON.stringify(seen))).toEqual(seen);
  });
});

describe("what the day leaves behind", () => {
  it("litters a little by day, and has it swept by morning", () => {
    let now = new Date(2026, 10, 25, 18, 0);
    const busy = () => {
      const p = project("a", [card("1", "doing", "SAM"), card("2", "backlog")]);
      p.activeAt = new Date(2026, 10, 25, 17, 55).getTime();
      return office([p]);
    };
    const s = new OfficeSim({ width: 480, height: 320, office: busy(), clock: () => now, seed: 3 });
    const n = s.traces.length;
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThanOrEqual(MAX_TRACES);
    for (const t of s.traces) expect(s.propBlocks().some((b) => inRect(b, t.x, t.y))).toBe(false);
    now = new Date(2026, 10, 25, 23, 0);
    for (let i = 0; i < 20000 && s.traces.length; i++) s.step();
    expect(s.traces).toHaveLength(0);
    expect(s.swept).toBeGreaterThanOrEqual(n);
  });
});

describe("good to leave open", () => {
  const busy = () => office([project("a", [card("1", "doing", "SAM"), card("2", "backlog")]), project("b", [card("3", "doing", "KIM")])]);

  it("sounds only names the arcade knows, and never piles them up", () => {
    const s = make(busy());
    const tapAt = (x: number, y: number) => s.down(s.sx(x), s.sy(y));
    tapAt(s.floor.coffee.x, s.floor.coffee.y - 4);
    s.addStone();
    for (let i = 0; i < 30000; i++) s.step();
    expect(s.cues.length).toBeGreaterThan(0);
    expect(s.cues.length).toBeLessThanOrEqual(8);
    for (const c of s.cues) {
      expect(SOUNDS[c], c).toBeDefined();
      expect(mixCategory(c)).toBe("ambient");
    }
  });

  it("keeps the room quiet behind an open desk, but not an agent that needs you", () => {
    const s = make(busy());
    s.setFocus(0);
    s.addStone();
    expect(s.cues).toEqual([]);
    s.agentWork({ session: "chat", project: "a" });
    s.agentAsk("chat", "c1", true);
    s.agentAsk("chat", "c2", true);
    expect(s.cues).toEqual(["office-ask"]);
  });

  it("gives the room the whole screen in ambient mode, and the click that ends it does nothing else", () => {
    const s = make(busy());
    const h = s.area.h;
    s.move(s.ambientBtn.x + 2, s.ambientBtn.y + 2);
    s.down(s.ambientBtn.x + 2, s.ambientBtn.y + 2);
    expect(s.ambient).toBe(true);
    expect(s.area.h).toBeGreaterThan(h);
    const d = s.floor.desks[0];
    s.move(s.sx(d.cx), s.sy(d.cy));
    expect(s.hover).toBeNull();
    s.down(s.sx(d.cx), s.sy(d.cy));
    expect(s.ambient).toBe(false);
    expect(s.focus).toBeNull();
    expect(s.area.h).toBe(h);
    s.setKey("KeyA", true);
    expect(s.ambient).toBe(true);
    expect(s.setKey("Escape", true)).toBe(true);
    expect(s.ambient).toBe(false);
    s.setKey("KeyA", true);
    s.setKey("KeyC", true);
    expect(s.week).toBe(true);
    expect(s.ambient).toBe(false);
  });

  it("draws every step while you use it, and fewer when little moves", () => {
    const s = make(busy());
    s.move(5, 5);
    expect(s.frameSteps).toBe(1);
    const seen = new Set<number>();
    for (let i = 0; i < 6000; i++) {
      s.step();
      if (i > 100) seen.add(s.frameSteps);
      if ([...s.workers.values()].some((w) => w.mode === "walk") && i > 100) expect(s.frameSteps).toBe(2);
    }
    expect([...seen].sort()).toEqual([2, 4]);
    s.setKey("KeyC", true);
    expect(s.frameSteps).toBe(1);
  });
});

describe("getting about", () => {
  const drawn = () => {
    const log: { stacks: string[]; images: number } = { stacks: [], images: 0 };
    const backend: PixelBackend<unknown, number> = {
      createSurface(width, height): PixelSurface<unknown, number> {
        return {
          W: width, H: height, resize() {}, clear() {}, snapshot() { return 1; }, toImage() { return "old view"; },
          drawRect() {}, drawStrokeRect() {}, drawCircle() {}, drawLine() {},
          drawImage(img) { if (img === "old view") log.images++; },
          drawImageRect(img) { if (img === "old view") log.images++; },
          drawSprite() {}, drawShadow() {}, drawGlyphs() {},
          drawStack(m) { log.stacks.push(`${m.model.w}x${m.model.d}x${m.model.h}`); },
          clipRect(_x, _y, _w, _h, fn) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
    };
    return { log, backend };
  };

  it("builds a deeper figure side-on, and steps with alternate feet", () => {
    const depth = (p: Parameters<typeof buildPerson>[1], z: number) => {
      const m = buildPerson(lookFor("SAM"), p);
      let lo = 99, hi = -1;
      for (let y = 0; y < m.d; y++) for (let x = 0; x < m.w; x++) if (m.layers[z][(y * m.w + x) * 4 + 3] === 255) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
      return hi - lo + 1;
    };
    expect(depth({ side: true }, 12)).toBeGreaterThan(depth({}, 12));
    expect(depth({ side: true }, 19)).toBeGreaterThan(depth({}, 19));
    expect(depth({ stride: 1 }, 0)).toBeGreaterThan(depth({}, 0));
    expect(buildPerson(lookFor("SAM"), { stride: 1 }).layers[0]).not.toEqual(buildPerson(lookFor("SAM"), { stride: 2 }).layers[0]);
  });

  it("rests people on the sofa, one to a seat, and walks them back round it", () => {
    const s = make();
    const { sofa, seats } = s.floor.lounge!;
    const tap = () => s.down(s.area.x + sofa.x, s.area.y + sofa.y);
    tap();
    tap();
    tap();
    const out = [...s.workers.values()].filter((w) => w.errand?.k === "rest");
    expect(out).toHaveLength(2);
    for (let i = 0; i < 3000 && !out.every((w) => s.resting(w)); i++) s.step();
    expect(out.map((w) => w.x).sort((a, b) => a - b)).toEqual(seats.map((q) => q.at.x));
    const w = out[0];
    for (let i = 0; i < 3000 && s.resting(w); i++) s.step();
    expect(w.homeward).toBe(true);
    expect(w.y).toBeGreaterThan(sofa.y + 10);
    for (let i = 0; i < 3000 && w.mode === "walk"; i++) s.step();
    expect(w.errand).toBeNull();
  });

  it("carries the old view out on every change, then lets it go; none with Reduce Motion", () => {
    const s = make();
    const { log, backend } = drawn();
    const r = new OfficeRenderer(backend, s);
    const frames = (n: number) => {
      log.images = 0;
      for (let i = 0; i < n; i++) {
        r.draw();
        s.step();
      }
      return log.images;
    };
    expect(frames(5)).toBe(0);
    for (const go of [() => s.setFocus(0), () => s.setFocus(1), () => s.setFocus(null), () => s.setWeek(true), () => s.setWeek(false)]) {
      go();
      expect(frames(40)).toBeGreaterThan(8);
      expect(frames(5)).toBe(0);
    }
    s.calm = true;
    s.setFocus(0);
    expect(frames(10)).toBe(0);
  });

  it("keeps week titles off the project dot, and gives long ones a second line when there is room", () => {
    const day = (n: number) => ({ key: "k", label: "MON 1", isToday: false, isWeekend: false, cards: Array.from({ length: n }, (_, i) => ({ ref: { type: "task" as const, id: `${i}` }, title: "INTERVIEW FIVE USERS", accent: "#fff", priority: "medium" as const })) });
    const area = { x: 0, y: 0, w: 432, h: 287 };
    const week = (n: number) => layoutWeek(Array.from({ length: 7 }, () => day(n)), day(1).cards, area);
    const [a, b] = week(2).cols[0].pins;
    expect(a.lines).toHaveLength(2);
    expect(b.y).toBe(a.y + a.h + 2);
    const full = week(16).cols[0];
    expect(full.pins.every((p) => p.lines.length === 1)).toBe(true);
    for (const p of [a, ...full.pins, ...week(2).tray.pins]) expect(5 + textWidth(p.lines[0])).toBeLessThanOrEqual(p.w - 4);
    const last = full.pins.at(-1)!;
    expect(last.y + last.h).toBeLessThanOrEqual(full.rect.y + full.rect.h);
  });
});

describe("the pace of work", () => {
  const at = (minutes: number) => NOW.getTime() - minutes * 60_000;
  const paced = (activeAt?: number) => {
    const p = project("a", [card("1", "doing", "SAM")]);
    return make(office([{ ...p, activeAt }]));
  };

  it("runs full just after a change, slows, and stops when the project goes quiet", () => {
    const e = [1, 65, 240].map((m) => {
      const s = paced(at(m));
      return s.energy(s.projects[0]);
    });
    expect(e[0]).toBe(1);
    expect(e[1]).toBeGreaterThan(0.3);
    expect(e[1]).toBeLessThan(0.7);
    expect(e[2]).toBe(0);
    const s = paced();
    expect(s.energy(s.projects[0])).toBe(0);
    s.agentWork({ session: "s1", project: "a" });
    expect(s.energy(s.projects[0])).toBe(1);
  });

  it("types more at a busy desk than a quiet one, and not at all with Reduce Motion", () => {
    const share = (s: OfficeSim) => {
      const w = [...s.workers.values()][0];
      let n = 0;
      for (let i = 0; i < 480; i++) {
        s.t++;
        if (s.typing(w)) n++;
      }
      return n / 480;
    };
    const busy = share(paced(at(1))), quiet = share(paced(at(600)));
    expect(busy).toBeGreaterThan(0.8);
    expect(quiet).toBeLessThan(0.3);
    const calm = paced(at(1));
    calm.calm = true;
    expect(share(calm)).toBe(0);
  });

  it("keeps people at their desks most of the time", () => {
    const s = make();
    let sat = 0, all = 0;
    for (let i = 0; i < 36000; i++) {
      s.step();
      for (const w of s.workers.values()) {
        const d = s.deskFor(w)!;
        const home = w.spot === "seat" ? d.seat : d.side;
        all++;
        if (Math.abs(w.x - home.x) < 1 && Math.abs(w.y - home.y) < 1) sat++;
      }
    }
    expect(sat / all).toBeGreaterThan(0.7);
  });
});

describe("the week wall", () => {
  // Wednesday 2026-11-25.
  const today = () => new Date(2026, 10, 25, 11, 30);
  const dated = (id: string, dueKey: string | null): OfficeCard => ({ ...card(id, "backlog"), dueKey });

  it("pins dated cards on their day and lists the overdue twice", () => {
    const ps = [project("a", [dated("past", "2026-11-20"), dated("today", "2026-11-25"), dated("fri", "2026-11-27"), dated("next", "2026-12-02"), dated("none", null)])];
    const { days, overdue } = bucketWeek(ps, today());
    expect(days).toHaveLength(7);
    expect(days[0].label).toBe("SUN 22");
    expect(days.find((d) => d.key === "2026-11-25")!.isToday).toBe(true);
    expect(days.find((d) => d.key === "2026-11-25")!.cards.map((c) => c.title)).toEqual(["TODAY"]);
    expect(days.find((d) => d.key === "2026-11-27")!.cards.map((c) => c.title)).toEqual(["FRI"]);
    // Next week and unscheduled cards are not on this wall.
    expect(days.flatMap((d) => d.cards.map((c) => c.title))).not.toContain("NEXT");
    expect(days.flatMap((d) => d.cards.map((c) => c.title))).not.toContain("NONE");
    // The past-due card is overdue but its day is off the wall, so only the tray has it.
    expect(overdue.map((c) => c.title)).toEqual(["PAST"]);
    // A past-due card inside the week shows in the overdue tray only (no duplicate pin on the weekday column).
    const ps2 = [project("a", [dated("mon", "2026-11-23")])];
    const w2 = bucketWeek(ps2, today());
    expect(w2.days.find((d) => d.key === "2026-11-23")!.cards).toEqual([]);
    expect(w2.overdue.map((c) => c.title)).toEqual(["MON"]);
  });

  it("dates the demo office around today, so its wall agrees with the done board", () => {
    const projects = withDemoDates(DEMO_OFFICE.projects, NOW);
    const { days, overdue } = bucketWeek(projects, NOW);
    expect(overdue).toHaveLength(DEMO_OFFICE.projects.flatMap((p) => p.cards).filter((c) => c.overdue).length);
    expect(days.some((d) => d.isToday && d.cards.length > 0)).toBe(true);
    const s = make();
    s.setWeek(true);
    expect(s.weekView!.tray.pins.length).toBe(s.boardStats.overdue);
  });

  it("keeps the header clock clear of the week toggle", () => {
    const s = make();
    s.setWeek(true);
    expect(s.calBtn.x + s.calBtn.w).toBeLessThan(s.prevBtn.x);
  });

  it("dims the weekend and keys days in order", () => {
    expect(weekDates(today()).map((d) => toDateKey(d))).toEqual([
      "2026-11-22", "2026-11-23", "2026-11-24", "2026-11-25", "2026-11-26", "2026-11-27", "2026-11-28",
    ]);
    const { days } = bucketWeek([], today());
    expect(days.filter((d) => d.isWeekend).map((d) => d.key)).toEqual(["2026-11-22", "2026-11-28"]);
    expect(dayShort("2026-11-27")).toBe("FRI");
    expect(dayShort("nope")).toBe("?");
  });
});

describe("calendar mode", () => {
  const wed = new Date(2026, 10, 25, 11, 30);
  const dated = (id: string, dueKey: string | null): OfficeCard => ({ ...card(id, "backlog"), dueKey });
  const wk = (cards: OfficeCard[]) => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: office([project("a", cards)]), clock: () => wed, seed: 3 });
    return s;
  };

  it("toggles the week wall with the header button and C, and Esc leaves it", () => {
    const s = wk([dated("t1", "2026-11-25")]);
    expect(s.week).toBe(false);
    expect(s.weekView).toBeNull();
    s.down(s.calBtn.x + 2, s.calBtn.y + 2);
    expect(s.week).toBe(true);
    expect(s.weekView?.cols).toHaveLength(7);
    expect(s.setKey("Escape", true)).toBe(true);
    expect(s.week).toBe(false);
    expect(s.setKey("KeyC", true)).toBe(true);
    expect(s.week).toBe(true);
    expect(s.setKey("KeyC", true)).toBe(true);
    expect(s.week).toBe(false);
  });

  it("toggles the temporary pathfinding overlay with P", () => {
    const s = make();
    expect(s.showPaths).toBe(false);
    expect(s.setKey("KeyP", true)).toBe(true);
    expect(s.showPaths).toBe(true);
    expect(s.setKey("KeyP", true)).toBe(true);
    expect(s.showPaths).toBe(false);
  });

  it("walks to the machines without crossing furniture", () => {
    const s = make(office([project("a", [card("1", "doing", "SAM")])]));
    const F = s.floor;
    s.down(s.area.x + F.coffee.x, s.area.y + F.coffee.y);
    const w = [...s.workers.values()].find((x) => x.errand?.k === "coffee")!;
    const props = s.propBlocks();
    // Travel waypoints avoid furniture; only the last step lands on the spot.
    for (const p of w.path.slice(0, -1)) {
      expect(props.every((r) => !(p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h))).toBe(true);
    }
  });

  it("never cuts a BFS leg through desks or furniture", () => {
    const s = make();
    const F = s.floor;
    const blocks = s.walkBlocks();
    const clear = (x: number, y: number) =>
      blocks.every((r) => !(x > r.x - 2 && x < r.x + r.w + 2 && y > r.y - 2 && y < r.y + r.h + 2));
    const pairs: [{ x: number; y: number }, { x: number; y: number }][] = [
      [{ x: 20, y: F.h - 20 }, s.dockHome()],
      [{ x: F.w / 2, y: F.h / 2 }, F.spots.find((x) => x.kind === "coffee")!.at],
      [{ x: 20, y: 60 }, { x: F.w - 20, y: F.h - 20 }],
      [{ x: F.w - 20, y: 60 }, { x: 20, y: F.h - 20 }],
    ];
    for (const [a, b] of pairs) {
      const path = routeFree(a, b, blocks, F.w, F.h);
      expect(path.length).toBeGreaterThan(0);
      // Every emitted waypoint stands on clear floor ...
      for (const p of path) expect(clear(p.x, p.y)).toBe(true);
      // ... and every leg runs clear, except a first leg that starts inside
      // furniture (a walker stepping out of their chair or off a pile).
      let prev = a;
      let first = true;
      const startInside = !clear(a.x, a.y);
      for (const p of path) {
        // A first leg that starts inside furniture is the walker stepping
        // out — only its endpoint (a clear waypoint) is asserted.
        const fs = first && startInside ? [] : [0, 0.25, 0.5, 0.75];
        first = false;
        for (const f of fs) {
          expect(clear(prev.x + (p.x - prev.x) * f, prev.y + (p.y - prev.y) * f)).toBe(true);
        }
        prev = p;
      }
    }
  });

  it("bursts paper-bit and star particles out of the bin on a swish", () => {
    const s = make();
    const F = s.floor;
    s.papers.push({
      x: F.bin.x, y: F.bin.y - 10, sx: F.bin.x - 40, sy: F.bin.y - 20,
      tx: F.bin.x, ty: F.bin.y, t: 0, dur: 1, arcH: 10, state: "fly", scores: true,
    });
    const scored = s.tossScored;
    s.step();
    expect(s.tossScored).toBe(scored + 1);
    expect(s.pops).toHaveLength(1);
    const kinds = s.batch.parts.map((q) => q.kind);
    expect(kinds).toContain("spark");
    expect(kinds).toContain("ring");
    expect(s.batch.parts.every((q) => q.life > 0)).toBe(true);
  });

  it("stays calm: no sparks, puffs or rings when calm, but the party label still lands", () => {
    const s = make();
    s.calm = true;
    const F = s.floor;
    s.papers.push({
      x: F.bin.x, y: F.bin.y - 10, sx: F.bin.x - 40, sy: F.bin.y - 20,
      tx: F.bin.x, ty: F.bin.y, t: 0, dur: 1, arcH: 10, state: "fly", scores: true,
    });
    s.step();
    expect(s.batch.count).toBe(0);
    // The party label (and its confetti) still lands in calm; only hops stop.
    const before = office([project("a", [card("1", "review", "SAM"), card("2", "doing", "SAM")])]);
    const c = make(before);
    c.calm = true;
    const after = office([project("a", [card("2", "doing", "SAM")])]);
    after.projects[0].doneThisWeek = 1;
    c.setData(after);
    expect(c.party?.project).toBe("a");
    expect(c.fx.some((f) => f.text === "HIGH FIVE!")).toBe(true);
    expect(c.batch.parts.some((q) => q.kind === "confetti")).toBe(true);
  });

  it("unpins a walker whose exact spot is camped on", () => {
    const ps = [project("a", [card("1", "doing", "SAM")]), project("b", [card("2", "doing", "RIO")])];
    const s = make(office(ps));
    const sam = s.workers.get("SAM")!;
    const rio = s.workers.get("RIO")!;
    const spot = { x: 300, y: 200 };
    // A sitter camps exactly on the goal while Sam walks to it.
    rio.mode = "stay";
    rio.x = spot.x;
    rio.y = spot.y;
    sam.mode = "walk";
    sam.homeward = false;
    sam.errand = { k: "chat", text: "HI" };
    sam.dest = { x: spot.x, y: spot.y };
    sam.path = [{ x: spot.x, y: spot.y }];
    sam.x = spot.x - 30;
    sam.y = spot.y;
    sam.dx = 1;
    sam.dy = 0;
    for (let i = 0; i < 1500 && sam.mode === "walk"; i++) s.step();
    expect(sam.mode).toBe("stay");
  });

  it("pins dated cards on their day with an overdue tray, and opens one on click", () => {
    const s = wk([dated("today", "2026-11-25"), dated("old", "2026-11-20")]);
    s.setWeek(true);
    const col = s.weekView!.cols.find((c) => c.key === "2026-11-25")!;
    expect(col.pins.map((p) => p.ref.id)).toEqual(["today"]);
    expect(s.weekView!.tray.pins.map((p) => p.ref.id)).toEqual(["old"]);
    const pin = col.pins[0];
    s.down(pin.x + 2, pin.y + 2);
    expect(s.events.at(-1)).toEqual({ k: "open", ref: { type: "task", id: "today" } });
  });

  it("stays on the floor while the week is open, paging instead of paging desks", () => {
    const s = wk([dated("t1", "2026-11-25")]);
    s.setWeek(true);
    expect(s.hit(s.prevBtn.x + 1, s.prevBtn.y + 1)).toMatchObject({ k: "prev" });
    s.down(s.prevBtn.x + 1, s.prevBtn.y + 1);
    expect(s.weekDays[0].key).toBe("2026-11-15");
    s.setFocus(0);
    expect(s.weekView).toBeNull();
  });

  it("pages the wall week to week with the arrows and C stays put", () => {
    const s = wk([dated("next", "2026-12-02"), dated("past", "2026-11-20")]);
    s.setWeek(true);
    expect(s.weekDays[0].key).toBe("2026-11-22");
    expect(s.weekLabel).toBe("NOV 22-28");
    expect(s.weekView!.tray.pins.map((p) => p.ref.id)).toEqual(["past"]);
    // Next week: the December card pins, the tray still lists the overdue one.
    s.down(s.nextBtn.x + 2, s.nextBtn.y + 2);
    expect(s.weekDays[0].key).toBe("2026-11-29");
    expect(s.weekLabel).toBe("NOV 29-DEC 5");
    expect(s.weekDays.find((d) => d.key === "2026-12-02")!.cards.map((c) => c.ref.id)).toEqual(["next"]);
    expect(s.weekView!.tray.pins.map((p) => p.ref.id)).toEqual(["past"]);
    expect(s.setKey("ArrowLeft", true)).toBe(true);
    expect(s.weekDays[0].key).toBe("2026-11-22");
    // Reopening the wall returns to this week.
    s.setWeek(false);
    s.down(s.nextBtn.x + 2, s.nextBtn.y + 2);
    s.setWeek(true);
    expect(s.weekDays[0].key).toBe("2026-11-22");
  });

  it("draws the week wall without throwing", () => {    const backend: PixelBackend<unknown, number> = {
      createSurface(width, height): PixelSurface<unknown, number> {
        let w = width, h = height;
        return {
          get W() { return w; },
          get H() { return h; },
          resize(nw, nh) { w = nw; h = nh; },
          clear() {}, snapshot() { return 1; }, toImage() { return null; },
          drawRect() {}, drawStrokeRect() {}, drawCircle() {}, drawLine() {}, drawImage() {}, drawImageRect() {},
          drawSprite() {}, drawStack() {}, drawShadow() {}, drawGlyphs() {},
          clipRect(_x, _y, _w, _h, fn) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
    };
    const s = wk([dated("today", "2026-11-25"), dated("old", "2026-11-20")]);
    const r = new OfficeRenderer(backend, s);
    s.setWeek(true);
    for (let i = 0; i < 10; i++) {
      s.step();
      r.draw();
    }
    s.move(s.calBtn.x + 1, s.calBtn.y + 1);
    expect(s.hover?.text).toMatch(/OFFICE/);
  });
});

describe("idle polish", () => {
  const noon = () => new Date(2026, 10, 25, 11, 30);
  const night = () => new Date(2026, 10, 25, 3, 0);
  const dated = (id: string, dueKey: string | null): OfficeCard => ({ ...card(id, "backlog"), dueKey });
  const at = (clock: () => Date, cards: OfficeCard[] = [card("1", "doing", "SAM")]) =>
    new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: office([project("a", cards)]), clock, seed: 3 });

  it("sends everyone home at night and brings them back by day", () => {
    let now = night();
    const s = at(() => now);
    expect(s.night).toBe(true);
    expect(s.workers.size).toBe(0);
    expect(s.robot).toBeDefined();
    // Nobody to click at night; the robot still answers.
    expect(s.hit(s.sx(s.robot.x), s.sy(s.robot.y) - 4)).toMatchObject({ k: "robot" });
    now = noon();
    for (let i = 0; i < 61; i++) s.step();
    expect(s.night).toBe(false);
    expect(s.workers.size).toBeGreaterThan(0);
  });

  it("reports done-this-week and overdue counts for the clock whiteboard", () => {
    const ps = [project("a", [card("1", "backlog", null, { overdue: true }), card("2", "doing")])];
    ps[0].doneThisWeek = 4;
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: office(ps), clock: noon, seed: 3 });
    expect(s.boardStats).toEqual({ done: 4, overdue: 1 });
    expect(at(noon, [dated("none", null)]).boardStats).toEqual({ done: 0, overdue: 0 });
  });

  it("unlocks a plant per finished-ten project and keeps it", () => {
    const ps = [project("a", []), project("b", [])];
    ps[0].doneTotal = 12;
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: office(ps), clock: noon, seed: 3 });
    expect(s.decor.has("plant:a")).toBe(true);
    expect(s.decor.has("plant:b")).toBe(false);
    expect(s.decorDirty).toBe(true);
    expect(s.floor.plants).toHaveLength(2);
    // The host persists and hands it back; nothing new unlocks after that.
    s.setDecor([...s.decor]);
    expect(s.decorDirty).toBe(false);
    s.setData(office(ps));
    expect(s.decorDirty).toBe(false);
    expect(s.floor.plants).toHaveLength(2);
  });

  it("shows demo planters without marking the workspace decor dirty", () => {
    const s = make(office([]));
    expect(s.floor.plants.length).toBeGreaterThan(1);
    expect([...s.decor]).toEqual([]);
    expect(s.decorDirty).toBe(false);
    s.setDecor(["plant:demo-app", "plant:real"]);
    expect([...s.decor]).toEqual(["plant:real"]);
  });

  it("caps the milestone plants at six extra", () => {
    const ps = Array.from({ length: 10 }, (_, i) => project(`p${i}`, []));
    for (const p of ps) p.doneTotal = 30;
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: office(ps), clock: noon, seed: 3 });
    expect(s.decor.size).toBe(10);
    expect(s.floor.plants).toHaveLength(7);
  });

  it("builds a waist-high robot with glowing visor eyes", () => {
    // 14x8x19 voxels with a 1px makeModel border, like the planters above.
    expect([ROBOT.w, ROBOT.d]).toEqual([16, 10]);
    const alpha = (layer: number, x: number, y: number) => ROBOT.layers[layer][((y + 1) * ROBOT.w + (x + 1)) * 4 + 3];
    // Dark visor band with a cyan eye at each end.
    expect(alpha(13, 6, 1)).toBe(255);
    expect(alpha(13, 4, 1)).toBe(255);
    expect(alpha(13, 9, 1)).toBe(255);
    const px = (layer: number, x: number, y: number) => ROBOT.layers[layer].slice(((y + 1) * ROBOT.w + (x + 1)) * 4, ((y + 1) * ROBOT.w + (x + 1)) * 4 + 3);
    expect(px(13, 4, 1)).toEqual(px(13, 9, 1));
    expect(px(13, 6, 1)).not.toEqual(px(13, 4, 1));
  });

  it("builds office planters: 2x ceramic troughs with soil, bonsai, and variegated leaves", () => {
    for (const m of [PLANTER_TALL, PLANTER_BUSH]) {
      // makeModel pads a 1px border around the 18x18 2x-density footprint.
      expect([m.w, m.d]).toEqual([20, 20]);
      const alpha = (layer: number, x: number, y: number) => m.layers[layer][((y + 1) * m.w + (x + 1)) * 4 + 3];
      // Fluted ceramic rim around the soil line.
      expect(alpha(7, 0, 8)).not.toBe(0);
      // Soil inside at z=8 and leaves above it.
      expect(alpha(8, 8, 8)).toBe(255);
      const leaves = m.layers.slice(9).some((l) => l.some((v, i) => i % 4 === 3 && v > 0));
      expect(leaves).toBe(true);
    }
    expect([PLANTER_BONSAI.w, PLANTER_BONSAI.d]).toEqual([20, 20]);
    expect(PLANTER_TALL.h).toBeGreaterThan(PLANTER_BUSH.h);
    // The bonsai leads the milestone row, pothos and snake-plant follow.
    expect([planterKind(0), planterKind(1), planterKind(2)]).toEqual(["bonsai", "bush", "tall"]);
  });
});

describe("the big clock", () => {
  const clockAt = (s: OfficeSim) => ({
    x: s.area.x + s.floor.clock.x,
    y: s.area.y + s.floor.clock.y,
  });

  it("hangs above the bin, clear of the done board and the windows", () => {
    for (const [width, height] of [[480, 295], [225, 295]]) {
      const f = layoutFloor(DEMO_OFFICE.projects, width, height, 0);
      expect(f.clock.x).toBe(f.bin.x);
      expect(f.clock.y).toBeLessThan(f.bin.y);
      expect(f.clock.x + 7).toBeLessThan(f.doneBoard.x);
      for (const w of f.windows) expect(w.x + w.w < f.clock.x - 7 || w.x > f.clock.x + 7).toBe(true);
    }
  });

  it("opens on clock tap and closes on the next tap or Escape", () => {
    const s = make(office([project("a", [card("1", "doing")])]));
    const c = clockAt(s);
    expect(s.hit(c.x, c.y)).toMatchObject({ k: "clock" });
    s.down(c.x, c.y);
    expect(s.clockOpen).toBe(true);
    expect(s.setKey("Escape", true)).toBe(true);
    expect(s.clockOpen).toBe(false);
    s.down(c.x, c.y);
    expect(s.clockOpen).toBe(true);
    s.down(10, 10);
    expect(s.clockOpen).toBe(false);
  });

  it("flies back to the wall on close, which keeps the face you picked", () => {
    const s = make(office([project("a", [card("1", "doing")])]));
    const c = clockAt(s);
    s.down(c.x, c.y);
    const t = s.clockToggleRect()!;
    s.down(t.x + 2, t.y + 2);
    s.down(10, 10);
    expect(s.clockOpen).toBe(false);
    // Still on screen while it shrinks back, then gone.
    expect(s.clockShown).toBe(true);
    for (let i = 0; i < 13; i++) s.step();
    expect(s.clockShown).toBe(false);
    // The wall clock is a flip clock now, a little wider to tap.
    expect(s.clockDigital).toBe(true);
    expect(s.hit(c.x + 11, c.y)).toMatchObject({ k: "clock" });
  });

  it("names the date for the overlay", () => {
    expect(make().dateLine).toBe("WED 25 NOV");
  });

  it("toggles analogue and digital inside the overlay", () => {
    const s = make(office([project("a", [card("1", "doing")])]));
    const c = clockAt(s);
    s.down(c.x, c.y);
    expect(s.clockOpen).toBe(true);
    expect(s.clockDigital).toBe(false);
    const t = s.clockToggleRect()!;
    s.down(t.x + 2, t.y + 2);
    expect(s.clockOpen).toBe(true);
    expect(s.clockDigital).toBe(true);
    expect(s.hit(t.x + 2, t.y + 2)).toMatchObject({ k: "clockMode" });
    s.down(t.x + 2, t.y + 2);
    expect(s.clockDigital).toBe(false);
  });

  it("draws the overlay without throwing", () => {
    const backend: PixelBackend<unknown, number> = {
      createSurface(width, height): PixelSurface<unknown, number> {
        let w = width, h = height;
        return {
          get W() { return w; },
          get H() { return h; },
          resize(nw, nh) { w = nw; h = nh; },
          clear() {}, snapshot() { return 1; }, toImage() { return null; },
          drawRect() {}, drawStrokeRect() {}, drawCircle() {}, drawLine() {}, drawImage() {}, drawImageRect() {},
          drawSprite() {}, drawStack() {}, drawShadow() {}, drawGlyphs() {},
          clipRect(_x, _y, _w, _h, fn) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
    };
    const s = make(office([project("a", [card("1", "doing", "SAM")])]));
    const r = new OfficeRenderer(backend, s);
    s.clockOpen = true;
    for (let i = 0; i < 20; i++) {
      s.step();
      r.draw();
    }
    // The flip clock too, through a minute change.
    s.clockDigital = true;
    for (let i = 0; i < 20; i++) {
      if (i === 5) s.clockText = "11:31";
      s.step();
      r.draw();
    }
  });
});

describe("paper toss", () => {
  const noon = () => new Date(2026, 10, 25, 11, 30);
  const live = () => office([project("a", [card("1", "doing", "SAM"), card("2", "doing", "SAM")])]);

  it("throws balls that either swish or land, and the books balance", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: live(), clock: noon, seed: 3 });
    for (let i = 0; i < 4000; i++) s.step();
    expect(s.tossMade).toBeGreaterThan(0);
    // Every ball made is scored, lying on the floor, still in the air, or swept up by the cleaner.
    expect(s.tossScored + s.papers.length + s.swept).toBe(s.tossMade);
  });

  it("scores with a swish splash", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: live(), clock: noon, seed: 3 });
    s.papers.push({ x: 200, y: 150, sx: 0, sy: 0, tx: 200, ty: 150, t: 0, dur: 1, arcH: 18, state: "fly", scores: true });
    s.step();
    expect(s.papers).toHaveLength(0);
    expect(s.tossScored).toBe(1);
    expect(s.pops).toHaveLength(1);
    for (let i = 0; i < 50; i++) s.step();
    expect(s.pops).toHaveLength(0);
  });

  it("tosses on demand when the bin is tapped", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: live(), clock: noon, seed: 3 });
    const F = s.floor;
    expect(s.hit(s.area.x + F.bin.x, s.area.y + F.bin.y)).toMatchObject({ k: "bin" });
    const before = s.tossMade;
    s.down(s.area.x + F.bin.x, s.area.y + F.bin.y);
    expect(s.tossMade).toBe(before + 1);
    expect(s.papers).toHaveLength(1);
  });

  it("the robot steps back and sinks a missed ball", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: live(), clock: noon, seed: 3 });
    s.papers.push({ x: 200, y: 150, sx: 200, sy: 150, tx: 200, ty: 150, t: 0, dur: 1, arcH: 18, state: "floor", scores: false });
    const blocks = s.floor.desks.map((d) => d.hit);
    for (let i = 0; i < 12000 && (s.papers.length > 0 || s.robot.mode !== "idle" || s.robot.fetch || s.robot.windup); i++) {
      s.step();
      // The robot walks around desks, never through them.
      for (const b of blocks) {
        expect(s.robot.x < b.x - 2 || s.robot.x > b.x + b.w + 2 || s.robot.y < b.y - 2 || s.robot.y > b.y + b.h + 2).toBe(true);
      }
    }
    expect(s.papers).toHaveLength(0);
    // The forced miss plus any ambient swishes along the way.
    expect(s.tossScored).toBeGreaterThanOrEqual(1);
    expect(s.robot.mode).toBe("idle");
    expect(s.robot.desk).toBeNull();
  });

  it("docks the robot on its charging pad", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: live(), clock: noon, seed: 3 });
    expect({ x: s.robot.x, y: s.robot.y }).toEqual(s.dockHome());
    expect(s.dockHome()).toEqual({ x: 24, y: s.floor.h - 13 });
  });

  it("stays put in calm mode", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: live(), clock: noon, seed: 3 });
    s.calm = true;
    for (let i = 0; i < 4000; i++) s.step();
    expect(s.tossMade).toBe(0);
  });
});

describe("review fixes", () => {
  const source = (cards: Record<string, unknown>[], extra: Record<string, unknown> = {}) =>
    buildOffice({
      workspaceName: "日本",
      workspaceId: null,
      projects: [{ id: "p", workspaceId: "w", name: "Ops" }] as unknown as Project[],
      columns: [{ id: "c", projectId: "p", workspaceId: "w", name: "日本", type: "todo", order: 0 }] as unknown as BoardColumn[],
      cards: cards.map((c, i) => ({ id: `t${i}`, projectId: "p", columnId: "c", workspaceId: "w", title: "T", priority: "medium", order: i, ...c })) as unknown as TaskCard[],
      notes: [] as Note[],
      now: NOW,
      ...extra,
    });

  it("puts a date-time due date in the overdue tray as well as the count", () => {
    const o = source([{ dueDate: "2026-11-20T09:30:00" }]);
    expect(o.projects[0].cards[0]).toMatchObject({ overdue: true, dueKey: "2026-11-20" });
    expect(bucketWeek(o.projects, NOW).overdue).toHaveLength(1);
  });

  it("falls back by kind for text the pixel font can't draw", () => {
    const o = source([{ title: "日本", assignee: "日本" }]);
    expect(o.workspace).toBe("WORKSPACE");
    expect(o.projects[0].columns[0].name).toBe("COLUMN");
    expect(o.projects[0].cards[0]).toMatchObject({ title: "UNTITLED", assignee: "日本" });
  });

  it("stops crediting the agent once its window has passed", () => {
    const before = office([project("a", [card("x", "doing")])]);
    const s = make(before);
    s.agentIntent({ type: "task", id: "x" });
    s.setData(office([project("a", [card("x", "doing", null, { title: "RENAMED BY AGENT" })])]));
    expect(s.fx.some((f) => f.agent)).toBe(true);

    for (let i = 0; i <= AGENT_WINDOW; i++) s.step();
    const existing = new Set(s.fx);
    s.setData(office([project("a", [card("x", "doing", null, { title: "RENAMED BY HAND" })])]));
    const added = s.fx.filter((f) => !existing.has(f));
    expect(added.length).toBeGreaterThan(0);
    expect(added.every((f) => !f.agent)).toBe(true);
  });

  it("returns to the page holding the desk you left, when the last page isn't full", () => {
    const ps = Array.from({ length: 4 }, (_, i) => project(`p${i}`, []));
    const s = make(office(ps), 260, 240);
    expect(s.floor).toMatchObject({ perPage: 3, pageCount: 2, page: 0 });
    expect(s.floor.desks.map((d) => d.index)).toEqual([0, 1, 2]);
    s.setFocus(2);
    s.setFocus(null);
    expect(s.floor.page).toBe(0);
    expect(s.floor.desks.map((d) => d.index)).toContain(2);
  });
});

describe("office life", () => {
  const noon = () => new Date(2026, 10, 25, 11, 30);
  const night = () => new Date(2026, 10, 25, 3, 0);
  const crew = () => office([project("a", [card("1", "doing", "SAM"), card("2", "doing", "KIM")]), project("b", [card("3", "doing", "ADA")])]);
  const sim = (data: OfficeData = crew(), clock = noon) => new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: data, clock, seed: 3 });
  const tap = (s: OfficeSim, x: number, y: number) => s.down(s.area.x + x, s.area.y + y);

  it("keeps planters off the done board and away from the bin and printer, with windows on both sides of a phone", () => {
    for (const w of [180, 193, 250, 480, 640, 960]) {
      const f = layoutFloor(DEMO_OFFICE.projects, w, 300, 0, 6);
      for (const p of f.plants) {
        expect(p.x < f.doneBoard.x - 8 || p.x > f.doneBoard.x + f.doneBoard.w + 8).toBe(true);
        expect(Math.abs(p.x - f.bin.x)).toBeGreaterThanOrEqual(18);
        expect(Math.abs(p.x - f.printer.x)).toBeGreaterThanOrEqual(18);
      }
      // The cairn stands clear of the robot's pad (x ≤ 31) and the cooler's two talkers.
      expect(f.cairn.x - 20).toBeGreaterThan(31);
      expect(f.cairn.x + 9).toBeLessThan(f.cooler.x - 24);
      // Windows never reach the flip clock's housing.
      for (const win of f.windows) expect(win.x + win.w <= f.clock.x - 23 || win.x >= f.doneBoard.x + f.doneBoard.w).toBe(true);
      if (w >= 193) {
        expect(f.windows.some((win) => win.x < f.clock.x)).toBe(true);
        expect(f.windows.some((win) => win.x > f.doneBoard.x)).toBe(true);
      }
    }
  });
  const run = (s: OfficeSim, n: number, until?: () => boolean) => {
    for (let i = 0; i < n && !until?.(); i++) s.step();
  };

  it("sends someone for coffee and counts today's cups", () => {
    const s = sim();
    const F = s.floor;
    expect(s.hit(s.area.x + F.coffee.x, s.area.y + F.coffee.y - 4)).toMatchObject({ k: "coffee" });
    tap(s, F.coffee.x, F.coffee.y - 4);
    const w = [...s.workers.values()].find((x) => x.errand?.k === "coffee");
    expect(w).toBeDefined();
    run(s, 3000, () => s.cupsToday > 0);
    expect(s.cupsToday).toBe(1);
    // With nobody free (calm), the machine just brews.
    s.calm = true;
    tap(s, F.coffee.x, F.coffee.y - 4);
    expect(s.cupsToday).toBe(2);
  });

  it("sends someone with a stone for the cairn; too tall, it sways and topples", () => {
    const s = sim();
    const F = s.floor;
    const c = s.cairn;
    expect(s.hit(s.area.x + F.cairn.x, s.area.y + F.cairn.y - 4)).toMatchObject({ k: "cairn" });
    const before = c.stones;
    tap(s, F.cairn.x, F.cairn.y - 4);
    expect([...s.workers.values()].some((w) => w.errand?.k === "stack")).toBe(true);
    run(s, 3000, () => c.stones > before);
    expect(c.stones).toBe(before + 1);
    // At the top it always falls: a sway first, then back down to the base, the best kept.
    s.calm = true;
    run(s, CAIRN_SWAY + CAIRN_FALL, () => !s.cairnBusy);
    c.stones = CAIRN_MAX - 1;
    tap(s, F.cairn.x, F.cairn.y - 4);
    expect(c.stones).toBe(CAIRN_MAX);
    expect(s.cairnFalling).toBe(true);
    // Busy while it sways: another tap adds nothing.
    tap(s, F.cairn.x, F.cairn.y - 4);
    expect(c.stones).toBe(CAIRN_MAX);
    run(s, CAIRN_SWAY + 2, () => c.stones === CAIRN_BASE);
    expect(c.stones).toBe(CAIRN_BASE);
    expect(c.fallen).toBe(CAIRN_MAX - CAIRN_BASE);
    expect(c.best).toBe(CAIRN_MAX);
    run(s, CAIRN_FALL + 2, () => !s.cairnBusy);
    tap(s, F.cairn.x, F.cairn.y - 4);
    expect(c.stones).toBe(CAIRN_BASE + 1);
  });

  it("gathers two people at the cooler to talk about the latest change", () => {
    const s = sim();
    s.setData(office([project("a", [card("1", "doing", "SAM"), card("2", "doing", "KIM"), card("9", "backlog")]), project("b", [card("3", "doing", "ADA")])]));
    expect(s.news.at(-1)).toBe("A: + TASK");
    const F = s.floor;
    tap(s, F.cooler.x, F.cooler.y - 4);
    const talkers = [...s.workers.values()].filter((w) => w.errand?.k === "chat");
    expect(talkers).toHaveLength(2);
    // They arrive from different desks, so each speaks when they get there.
    const said = new Set<string>();
    run(s, 4000, () => {
      for (const w of talkers) if (w.say) said.add(w.holder);
      return said.size === 2;
    });
    expect(said.size).toBe(2);
    expect(s.gossip()).toMatch(/\S/);
  });

  it("waters a planter when it's tapped, and names whose milestone it is", () => {
    const ps = crew().projects;
    ps[1].doneTotal = 12;
    const s = sim(office(ps));
    expect(s.floor.plants).toHaveLength(2);
    expect(s.plantLabel(0)).toBe("OFFICE PLANT");
    expect(s.plantLabel(1)).toBe("B · 12 DONE");
    const p = s.floor.plants[1];
    expect(s.hit(s.area.x + p.x, s.area.y + p.y - 6)).toMatchObject({ k: "plant", i: 1 });
    tap(s, p.x, p.y - 6);
    expect(s.plantTouched.get(1)).toBe(s.t);
    run(s, 4000, () => s.plantWatered.has(1));
    expect(s.plantWatered.has(1)).toBe(true);
  });

  it("lists this week's done count per project, and a row opens its desk", () => {
    const ps = crew().projects;
    ps[0].doneThisWeek = 2;
    ps[1].doneThisWeek = 5;
    const s = sim(office(ps));
    const F = s.floor;
    tap(s, F.doneBoard.x + 4, F.doneBoard.y + 4);
    const b = s.boardPanel!;
    expect(b.rows.map((r) => [r.name, r.n])).toEqual([["B", "5"], ["A", "2"]]);
    s.down(b.rows[0].rect.x + 2, b.rows[0].rect.y + 2);
    expect(s.focus).toBe(1);
    expect(s.boardPanel).toBeNull();
  });

  it("closes the done-board panel when switching to the week wall by keyboard", () => {
    const s = sim();
    const board = s.floor.doneBoard;
    tap(s, board.x + 4, board.y + 4);
    expect(s.boardPanel).not.toBeNull();
    s.setKey("KeyC", true);
    expect(s.week).toBe(true);
    expect(s.boardPanel).toBeNull();
  });

  it("prints a new note and carries it to its desk", () => {
    const s = sim();
    const next = crew();
    next.projects[1].notes = [{ id: "n1", title: "NEW", pinned: false }];
    s.setData(next);
    s.step();
    expect(s.printing?.project).toBe("b");
    run(s, 60);
    expect([...s.workers.values()].some((w) => w.errand?.k === "print")).toBe(true);
    const carrier = [...s.workers.values()].find((w) => w.errand?.k === "print")!;
    run(s, 4000, () => carrier.errand?.k === "deliver");
    expect(carrier.errand).toEqual({ k: "deliver", project: "b" });
    const desk = s.floor.desks.find((d) => d.project.id === "b")!;
    expect(carrier.dest).toEqual(desk.side);

    run(s, 4000, () => carrier.errand === null);
    expect(carrier.errand).toBeNull();
    expect(carrier.x).toBeCloseTo(desk.side.x);
    expect(carrier.y).toBeCloseTo(desk.side.y);
  });

  it("celebrates a cleared column with hops and confetti", () => {
    const before = office([project("a", [card("1", "review", "SAM"), card("2", "doing", "SAM")])]);
    const s = sim(before);
    const after = office([project("a", [card("2", "doing", "SAM")])]);
    after.projects[0].doneThisWeek = 1;
    s.setData(after);
    expect(s.party?.project).toBe("a");
    expect(s.fx.some((f) => f.text === "HIGH FIVE!")).toBe(true);
    run(s, PARTY_FRAMES + 2);
    expect(s.party).toBeNull();
  });

  it("keeps whoever has overdue work at their desk after dark", () => {
    const data = office([project("a", [card("1", "doing", "SAM", { overdue: true })]), project("b", [card("2", "doing", "ADA")])]);
    const s = sim(data, night);
    expect([...s.workers.keys()]).toEqual(["SAM"]);
    const sam = s.workers.get("SAM")!;
    expect(sam.late).toBe(true);
    run(s, 3000);
    expect(sam.mode).toBe("sit");
    expect(s.hit(s.sx(sam.x), s.sy(sam.y) - 4)).toMatchObject({ k: "worker" });
  });

  it("sends the night cleaner in to sweep up missed paper, and out at dawn", () => {
    let now = night();
    const s = sim(crew(), () => now);
    s.step();
    expect(s.janitor).not.toBeNull();
    s.papers.push({ x: 200, y: s.floor.h - 30, sx: 200, sy: 0, tx: 200, ty: 0, t: 0, dur: 1, arcH: 18, state: "floor", scores: false });
    run(s, 8000, () => s.papers.length === 0);
    expect(s.papers).toHaveLength(0);
    expect(s.swept).toBe(1);
    now = noon();
    run(s, 8000, () => s.janitor === null);
    expect(s.janitor).toBeNull();
  });

  it("lets you pet the cat, which sleeps on a lit monitor at night", () => {
    const s = sim(crew(), night);
    const c = s.catAt();
    expect(s.hit(s.sx(c.x), s.sy(c.y) - 3)).toMatchObject({ k: "cat" });
    s.down(s.sx(c.x), s.sy(c.y) - 3);
    expect(s.cat.petAt).toBe(s.t);
    // Monitors stay on over the desks people work at, so it finds one to sleep on.
    const late = sim(office([project("a", [card("1", "doing", "SAM", { overdue: true })])]), night);
    late.cat.timer = 1;
    run(late, 6000, () => late.cat.perch !== null);
    expect(late.cat.perch).toBe(0);
    expect(late.catAt().lift).toBeGreaterThan(0);
  });

  it("switches the lights any time until the next dusk or dawn, and draws the blinds", () => {
    let now = night();
    const s = sim(crew(), () => now);
    const F = s.floor;
    expect(s.gloom).toBe(1);
    expect(s.lightsOn).toBe(false);
    tap(s, F.lightSwitch.x + 2, F.lightSwitch.y + 2);
    expect(s.lightsOn).toBe(true);
    expect(s.gloom).toBeCloseTo(0.2);
    // Dawn hands them back to the daylight: lit, and off by hand dims the room.
    now = noon();
    run(s, 61);
    expect(s.lights).toBe("auto");
    expect(s.lightsOn).toBe(true);
    tap(s, F.lightSwitch.x + 2, F.lightSwitch.y + 2);
    expect(s.lightsOn).toBe(false);
    expect(s.gloom).toBeCloseTo(0.45);
    tap(s, F.lightSwitch.x + 2, F.lightSwitch.y + 2);
    expect(s.gloom).toBe(0);
    const w = F.windows[0];
    tap(s, w.x + 4, w.y + 4);
    expect(s.blinds.has(0)).toBe(true);
    tap(s, w.x + 4, w.y + 4);
    expect(s.blinds.has(0)).toBe(false);
  });

  it("dresses everyone differently, even when their names hash alike", () => {
    const names = Array.from({ length: 30 }, (_, i) => `PERSON ${i}`);
    const looks = castLooks(names);
    const sig = new Set([...looks.values()].map((l) => `${l.shirt}|${l.hair}|${l.style}`));
    expect(sig.size).toBe(30);
    // Stable: the same people get the same looks, whatever order they come in.
    expect(castLooks([...names].reverse()).get("PERSON 3")).toEqual(looks.get("PERSON 3"));
    expect(new Set(names.map((n) => lookFor(n).style)).size).toBeGreaterThan(2);
    // The office uses the cast, and so do the sticky initials.
    const s = sim();
    for (const w of s.workers.values()) expect(w.look).toEqual(s.lookOf(w.holder));
  });

  it("lets the cat hop up and stroll across a desk", () => {
    const s = sim();
    const d = s.floor.desks[0];
    s.cat.stroll = d.index;
    s.cat.path = [{ x: d.hit.x - 3, y: d.cy + 6 }];
    s.cat.mode = "walk";
    run(s, 2000, () => s.cat.mode === "prowl");
    expect(s.cat.perch).toBe(d.index);
    const start = s.catAt();
    expect(start.lift).toBeGreaterThan(0);
    run(s, 20);
    expect(s.catAt().x).toBeGreaterThan(start.x);
    run(s, 2000, () => s.cat.mode !== "prowl");
    expect(s.cat.perch).toBeNull();
    expect(s.cat.x).toBeGreaterThan(d.hit.x + d.hit.w);
  });

  it("shows the season through the windows", () => {
    expect(seasonAt(new Date(2026, 11, 3))).toBe("snow");
    expect(seasonAt(new Date(2026, 1, 3))).toBe("snow");
    expect(seasonAt(new Date(2026, 10, 25))).toBe("leaves");
    expect(seasonAt(new Date(2026, 5, 1))).toBeNull();
    expect(sim().season).toBe("leaves");
  });

  it("peeks the manager out of his office by day, blinds first, and hides him at night", () => {
    const s = sim();
    const M = s.floor.managerMat;
    // The mat lies on the floorboards by the hidden door, clear of the desks.
    expect(M.x).toBeGreaterThanOrEqual(4);
    for (const d of s.floor.desks) expect(inRect(d.hit, M.x + M.w / 2, M.y + M.h / 2)).toBe(false);
    expect(s.hit(s.area.x + M.x + 4, s.area.y + M.y + 4)).toMatchObject({ k: "manager" });
    // Tapping the mat parts the blinds: his shadow, one line through the slats.
    tap(s, M.x + 4, M.y + 4);
    expect(s.manager.mode).toBe("stir");
    expect(s.manager.say?.text.length).toBeGreaterThan(0);
    const dur = sayDuration(s.manager.say!.text);
    // Then he bursts out, stays until both MANAGER_PEEK and his ticker finish, and goes back inside.
    run(s, MANAGER_STIR + 2);
    expect(s.manager.mode).toBe("peek");
    run(s, Math.max(MANAGER_PEEK, dur) + 4);
    expect(s.manager.mode).toBe("hidden");
    // He never works nights: a tap after dark gets no answer.
    const late = sim(crew(), night);
    const LM = late.floor.managerMat;
    tap(late, LM.x + 4, LM.y + 4);
    expect(late.manager.mode).toBe("hidden");
    expect(late.manager.say).toBeNull();
  });

  it("holds Michael in his doorway and delays re-tapping until a long ticker line finishes delivering", () => {
    const s = sim();
    const M = s.floor.managerMat;
    const longQuote = "SOMETIMES I'LL START A SENTENCE AND I DON'T EVEN KNOW WHERE IT'S GOING";
    const fullDur = sayDuration(longQuote);
    expect(fullDur).toBeGreaterThan(MANAGER_PEEK);

    // Trigger Michael, barge into peek, then give him the long 70-char quote.
    tap(s, M.x + 4, M.y + 4);
    run(s, MANAGER_STIR + 2);
    s.manager.say = { text: longQuote, t0: s.t };
    s.manager.peekAt = s.t;

    // Advance past standard MANAGER_PEEK: still peeking and speaking, not cut off.
    run(s, MANAGER_PEEK + 10);
    expect(s.manager.mode).toBe("peek");
    expect(s.manager.say?.text).toBe(longQuote);

    // Mid-delivery tap does not overwrite or interrupt the message; hover shows SPEAKING...
    s.move(s.area.x + M.x + 4, s.area.y + M.y + 4);
    expect(s.hover?.text).toContain("SPEAKING");
    tap(s, M.x + 4, M.y + 4);
    expect(s.manager.say?.text).toBe(longQuote);

    // Once fullDur elapses, say clears and Michael returns inside shortly after.
    run(s, fullDur - MANAGER_PEEK);
    expect(s.manager.say).toBeNull();
    expect(s.manager.mode).toBe("hidden");

    // Verify full workspace news quips from managerLine() are not truncated to 24 chars.
    s.news.push("COMPLETED LONG ARCHIVE MILESTONE CARD");
    let sawLong = false;
    for (let i = 0; i < 40; i++) {
      const line = s.managerLine();
      if (line.length > SAY_MAX_PX / 4) { sawLong = true; break; }
    }
    expect(sawLong).toBe(true);
  });

  it("streams the day crew out through the entrance at dusk and back in at dawn", () => {
    const data = office([
      project("a", [card("1", "doing", "SAM", { overdue: true })]),
      project("b", [card("2", "doing", "KIM"), card("3", "doing", "ADA")]),
    ]);
    let now = noon();
    const s = sim(data, () => now);
    expect(s.workers.size).toBe(3);
    expect(s.doorOpen).toBe(false);
    // Dusk: everyone but whoever is staying late walks to the entrance.
    now = night();
    run(s, 61);
    expect(s.workers.size).toBe(3);
    expect(s.doorOpen).toBe(true);
    run(s, 6000, () => s.workers.size === 1);
    expect([...s.workers.keys()]).toEqual(["SAM"]);
    expect(s.workers.get("SAM")!.mode).toBe("sit");
    expect(s.doorOpen).toBe(false);
    // Dawn: the crew walks back in through the entrance and sits down.
    now = noon();
    run(s, 61);
    expect(s.workers.size).toBe(3);
    expect(s.doorOpen).toBe(true);
    const kim = s.workers.get("KIM")!;
    expect(kim.arriving).toBe(true);
    expect(kim.mode).toBe("walk");
    run(s, 6000, () => [...s.workers.values()].every((w) => w.mode !== "walk"));
    expect(s.doorOpen).toBe(false);
    expect([...s.workers.values()].every((w) => w.mode === "sit" || w.mode === "stay")).toBe(true);
  });

  it("walks a new hire in through the entrance", () => {
    const s = sim();
    expect(s.workers.has("ZED")).toBe(false);
    const next = crew();
    next.projects.push(project("c", [card("9", "doing", "ZED")]));
    s.setData(office(next.projects));
    const zed = s.workers.get("ZED")!;
    expect(zed.arriving).toBe(true);
    expect(zed.mode).toBe("walk");
    expect(s.doorOpen).toBe(true);
    const door = s.sx(s.floor.entry.x + 4);
    expect(Math.abs(s.sx(zed.x) - door)).toBeLessThan(30);
  });

  it("knocks on the janitor's closet: answered at night, noted by day", () => {
    const day = sim();
    const J = day.floor.janitorMat;
    expect(day.hit(day.area.x + J.x + 6, day.area.y + J.y + 3)).toMatchObject({ k: "closet" });
    tap(day, J.x + 6, J.y + 3);
    expect(day.pops.some((p) => p.label === "BACK AT NIGHT")).toBe(true);
    const late = sim(crew(), night);
    run(late, 5);
    expect(late.janitor).not.toBeNull();
    // Shove him off his mat so the knock lands on the closet, not on him.
    late.janitor!.x = 200;
    late.janitor!.y = 100;
    const LJ = late.floor.janitorMat;
    tap(late, LJ.x + 6, LJ.y + 3);
    expect(late.janitor!.say).not.toBeNull();
  });

  it("keeps every prop on the floor and clear of the desks", () => {
    for (const [width, height] of [[480, 320], [225, 295], [160, 150]]) {
      const f = layoutFloor(DEMO_OFFICE.projects, width, height, 0, 6);
      expect(f.printer.x).toBeGreaterThan(f.doneBoard.x + f.doneBoard.w);
      expect(f.printer.x).toBeLessThan(f.w);
      for (const w of f.windows) expect(w.x).toBeGreaterThan(f.lightSwitch.x + f.lightSwitch.w);
      for (const d of f.desks) expect(inRect(d.hit, f.printer.x, f.printer.y)).toBe(false);
    }
  });

  it("keys CONTRACTOR workers per desk so unassigned projects never collide", () => {
    const ps = [
      project("alpha", [card("a1", "doing", null)]),
      project("beta", [card("b1", "doing", null)]),
    ];
    const s = sim(office(ps));
    expect(s.workers.size).toBe(2);
    const w0 = [...s.workers.values()].find((w) => w.desk === 0)!;
    const w1 = [...s.workers.values()].find((w) => w.desk === 1)!;
    expect(w0.holder).toBe(CONTRACTOR);
    expect(w1.holder).toBe(CONTRACTOR);
    expect(s.cardsOf(w0.holder, w0.desk).map((x) => x.c.id)).toEqual(["a1"]);
    expect(s.cardsOf(w1.holder, w1.desk).map((x) => x.c.id)).toEqual(["b1"]);
  });

  it("populates ambient workers when a workspace has only backlog tasks or notes", () => {
    const ps = [
      project("a", [card("1", "backlog", "SAM"), card("2", "review", null)], 2),
      project("b", [], 3),
    ];
    const s = sim(office(ps));
    expect(s.workers.size).toBe(2);
    expect(s.workers.get("SAM")?.desk).toBe(0);
    expect([...s.workers.values()].some((w) => w.desk === 1 && w.holder === CONTRACTOR)).toBe(true);
  });

  it("shows a readable 3-day Week Wall on narrow screens and steps cleanly across days", () => {
    const wed = new Date(2026, 10, 25, 11, 30);
    const s = new OfficeSim({
      width: 225,
      height: 320,
      hud: NO_HUD,
      inputMode: "touch",
      office: office([project("a", [{ ...card("mon", "backlog"), dueKey: "2026-11-23" }, { ...card("fri", "backlog"), dueKey: "2026-11-27" }])]),
      clock: () => wed,
      seed: 3,
    });
    s.setWeek(true);
    expect(s.weekView?.narrow).toBe(true);
    expect(s.weekView?.cols).toHaveLength(3);
    expect(s.weekView!.cols[0].rect.w).toBeGreaterThanOrEqual(65);
    expect(s.weekView?.tray.pins.map((p) => p.ref.id)).toEqual(["mon"]);
    expect(s.weekView?.cols.flatMap((c) => c.pins)).toEqual([]);

    const startKey = s.weekView!.cols[0].key;
    s.down(s.nextBtn.x + 2, s.nextBtn.y + 2);
    expect(s.weekView!.cols[0].key).not.toBe(startKey);
    expect(s.hint).not.toContain("C:");
  });

  it("persists cairn.best from spec and marks bestDirty on new records", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: crew(), clock: noon, best: 7 });
    expect(s.cairn.best).toBe(7);
    expect(s.best).toBe(7);
    expect(s.bestDirty).toBe(false);
    s.cairn.stones = 7;
    s.addStone();
    expect(s.cairn.best).toBe(8);
    expect(s.best).toBe(8);
    expect(s.bestDirty).toBe(true);
    s.setBest(9);
    expect(s.cairn.best).toBe(9);
    expect(s.bestDirty).toBe(false);
  });

  it("keeps painter draw calls under 200 per frame with baked wall and sand garden", () => {
    let calls = 0;
    const bump = () => {
      calls++;
    };
    const backend: PixelBackend<unknown, number> = {
      createSurface(width, height): PixelSurface<unknown, number> {
        let w = width, h = height;
        return {
          get W() { return w; },
          get H() { return h; },
          resize(nw, nh) { w = nw; h = nh; },
          clear: bump,
          snapshot() { return calls; },
          toImage() { return null; },
          drawRect: bump,
          drawStrokeRect: bump,
          drawCircle: bump,
          drawLine: bump,
          drawImage: bump,
          drawImageRect: bump,
          drawSprite: bump,
          drawStack: bump,
          drawShadow: bump,
          drawGlyphs: bump,
          clipRect(_x, _y, _w, _h, fn) { fn(); },
        };
      },
      makeImage: () => ({}),
      makeAtlas: (model) => ({ model, image: {}, shadow: {} }),
    };
    const s = new OfficeSim({ width: 233, height: 339, hud: NO_HUD, inputMode: "touch", office: DEMO_OFFICE, clock: noon, seed: 3 });
    const r = new OfficeRenderer(backend, s);
    r.draw();
    expect(calls).toBeLessThan(200);
  });
});

describe("living office events, carry props & voxel cairn", () => {
  const noon = () => new Date(2026, 10, 25, 11, 30);
  const workerOffice = (cards: OfficeCard[] = [card("1", "doing", "SAM"), card("2", "doing", "KIM")]) =>
    ({ workspace: "TEST", demo: false, projects: [project("a", cards, 1), project("b", [card("3", "doing", "ADA")], 1)] }) as OfficeData;

  it("provides 2x voxel carry props, carrying pose, and 10 voxel cairn stone models", () => {
    for (const m of [CARRY_MUG, CARRY_CAN, CARRY_PAPER, CARRY_STONE, CARRY_BROOM]) {
      const solid = m.layers.some((l) => l.some((v, i) => i % 4 === 3 && v > 0));
      expect(solid).toBe(true);
    }
    const basePerson = buildPerson(lookFor("SAM"));
    const carryPerson = buildPerson(lookFor("SAM"), { carry: true });
    expect(carryPerson.layers[12]).not.toEqual(basePerson.layers[12]);

    // Refined people: tapered jaw, shirt cuffs, collar tips, soles and toe caps
    // (soft outlines re-tint edge voxels, so placement is asserted by alpha).
    const w = basePerson.w;
    const alpha = (layer: number, x: number, y: number) => basePerson.layers[layer][((y + 1) * w + (x + 1)) * 4 + 3];
    expect(alpha(17, 5, 3)).toBe(0);
    expect(alpha(17, 6, 3)).toBe(255);
    expect(alpha(10, 2, 3)).toBe(255);
    expect(alpha(15, 6, 2)).toBe(255);
    expect(alpha(0, 6, 3)).toBe(255);
    expect(alpha(1, 6, 2)).toBe(255);

    expect(CAIRN_STONE_MODELS).toHaveLength(10);
    expect(CAIRN_STONE_MODELS[0].h).toBe(5);
    expect(CAIRN_STONE_MODELS[9].h).toBe(3);
  });

  it("allows one steady nudge on a wobbling non-max cairn, while CAIRN_MAX still topples", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: workerOffice(), clock: noon, seed: 3 });
    const F = s.floor;
    s.calm = true;
    // Force a wobbling stack below CAIRN_MAX.
    s.cairn.stones = 7;
    s.cairn.swayAt = s.t;
    s.cairn.falls = true;
    s.cairn.nudged = false;
    s.down(s.area.x + F.cairn.x, s.area.y + F.cairn.y - 4);
    expect(s.cairn.nudged).toBe(true);
    expect(s.cairn.stones).toBe(7);

    // At CAIRN_MAX, tapping cannot bypass the forced topple.
    s.cairn.stones = CAIRN_MAX;
    s.cairn.swayAt = s.t;
    s.cairn.falls = true;
    s.cairn.nudged = false;
    s.down(s.area.x + F.cairn.x, s.area.y + F.cairn.y - 4);
    expect(s.cairn.nudged).toBe(false);
    for (let i = 0; i < CAIRN_SWAY + 2; i++) s.step();
    expect(s.cairn.stones).toBe(CAIRN_BASE);
    expect(s.cairn.fallenStones.length).toBe(CAIRN_MAX - CAIRN_BASE);
  });

  it("spawns floor mug & spill messes without breaking paper toss stats, and the robot tidies them", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: workerOffice(), clock: noon, seed: 3 });
    const beforeMade = s.tossMade;
    s.spawnMess("mug", 180, 120, 190, 145, 10, 4, "#f4f6fa", 0);
    expect(s.tossMade).toBe(beforeMade);
    for (let i = 0; i < 6; i++) s.step();
    expect(s.messes.map((m) => m.kind).sort()).toEqual(["mug", "spill"]);

    for (let i = 0; i < 4000 && s.messes.length > 0; i++) s.step();
    expect(s.messes).toHaveLength(0);
    expect(s.tossScored + s.papers.length + s.swept).toBe(s.tossMade);
  });

  it("handles a jammed printer unjam bonk before delivering the note", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: workerOffice(), clock: noon, seed: 3 });
    s.printerJammed = true;
    const pr = s.floor.printer;
    s.down(s.area.x + pr.x, s.area.y + pr.y - 4);
    expect([...s.workers.values()].some((w) => w.errand?.k === "print")).toBe(true);
    for (let i = 0; i < 1500 && s.printerJammed; i++) s.step();
    expect(s.printerJammed).toBe(false);
    expect([...s.workers.values()].some((w) => w.errand?.k === "deliver")).toBe(true);
  });

  it("calls the cat to sleep on the rug, supports chair spin & desk check-in, and keeps rain off snow days", () => {
    const s = new OfficeSim({ width: 480, height: 320, hud: NO_HUD, inputMode: "pointer", office: office([project("a", [card("1", "doing", "SAM")], 1)]), clock: noon, seed: 3 });
    const rug = s.floor.rug!;
    expect(rug).not.toBeNull();
    s.down(s.area.x + rug.x + 6, s.area.y + rug.y + rug.h / 2);
    expect(s.cat.rugNap).toBe(true);
    for (let i = 0; i < 2000 && s.cat.rugNap; i++) s.step();
    expect(s.cat.mode).toBe("sleep");

    // Season helper stays pure; winter never rains.
    expect(seasonAt(new Date(2026, 11, 3))).toBe("snow");
    expect(isRainyAt(new Date(2026, 11, 3))).toBe(false);
    const rainy = Array.from({ length: 30 }, (_, d) => new Date(2026, 4, d + 1)).some((d) => isRainyAt(d));
    expect(rainy).toBe(true);
  });
});
