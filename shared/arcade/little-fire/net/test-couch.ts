import type { LinkWish } from "../../bridge";
import { NO_HUD } from "../../pixel/hud";
import { LittleFireSim } from "../sim";
import { CouchSeat, type CouchView } from "./couch";
import { Felag } from "./felag";
import { Fellowship } from "./session";

/** Two copies of the game at one screen, with the app's part in it (`prototypes/little-fire-tv/Couch.swift`). */
export function couch(width = 640, height = 360) {
  let now = 0, view: CouchView | undefined, second: Copy | null = null;
  const wishes: LinkWish[] = [], views: CouchView[] = [];
  /** News waits for the next tick, as it does on its way through the app. */
  let post: (() => void)[] = [];
  const copy = (side: 0 | 1) => {
    const sim = new LittleFireSim({ width, height, hud: NO_HUD, standalone: true, controller: true });
    const me = {
      sim,
      /** Set to hear that this copy's part of the screen is another size. */
      resize: (w: number, h: number) => sim.resize(sim.joined ? width / 2 : w, h),
      layout: () => me.resize(side || view === "split" ? width / 2 : width, height),
      fellowship: new Fellowship(sim, wish => {
        if (!second) wishes.push(wish);
        else if (wish.do === "send") {
          const { text } = wish, to = side ? first : second;
          post.push(() => to.fellowship.hear({ type: "link", is: "got", from: side ? "two" : "one", text }));
        } else if (wish.do === "leave") post.push(close);
      }, side ? 0 : 3, () => now, () => 42),
      seat: new CouchSeat(sim, wish => post.push(() => wish.do === "open" ? open() : show(wish.view)), () => me.layout()),
    };
    sim.felag = new Felag(sim, me.fellowship);
    return me;
  };
  type Copy = ReturnType<typeof copy>;
  const first: Copy = copy(0);
  const show = (next?: CouchView) => {
    view = next;
    if (next) views.push(next);
    for (const [side, one] of [first, second].entries()) one?.seat.hear({ type: "couch", is: "view", side: side as 0 | 1, view: next });
  };
  const open = () => {
    second ??= copy(1);
    show("whole");
    for (const [one, me, id] of [[first, "one", "two"], [second, "two", "one"]] as const) {
      one.fellowship.hear({ type: "link", is: "found", me, couch: true });
      one.fellowship.hear({ type: "link", is: "here", id });
    }
  };
  const close = () => {
    if (!second) return;
    second = null;
    first.fellowship.hear({ type: "link", is: "gone", id: "two" });
    show();
  };
  return {
    first, wishes, views,
    get second() { return second!; },
    get view() { return view; },
    pass(seconds: number): void {
      for (let i = 0; i < seconds * 60; i++) {
        now += 1000 / 60;
        const due = post;
        post = [];
        for (const act of due) act();
        for (const one of [first, second]) if (one) { one.sim.step(); one.seat.step(width / height); }
      }
    },
    /** Up to the first morning, both heroes at the fire. */
    begin(): void {
      first.seat.hear({ type: "couch", is: "knock" });
      this.pass(1);
      for (const { fellowship } of [first, second!]) fellowship.setReady(true);
      this.pass(3);
      first.sim.storyCard = second!.sim.storyCard = null;
    },
    /** Puts the first copy's heroes somewhere; the second hears of it. */
    put(...spots: [x: number, y: number][]): void {
      spots.forEach(([x, y], i) => Object.assign(first.sim.players[i].body, { x, y, z: first.sim.surfaceZ(x, y) }));
    },
  };
}
