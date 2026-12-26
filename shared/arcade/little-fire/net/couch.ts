/**
 * Two players on one screen. Each has a copy of the game of their own, joined
 * as any two friends are (`session.ts`), with the app carrying the text from one
 * to the other. The first player's copy hosts, sits on the left and says how the
 * screen is shared:
 *
 *   whole   the title, choosing heroes and the end: the first copy draws it all
 *   joined  they are close: the first copy draws the world for both, from a
 *           camera that pulls back as they part, and each its own player's
 *           buttons in their half
 *   split   too far apart for that: each copy draws its own half
 */
import type { CouchNews, CouchWish } from "../../bridge";
import type { PixelHud } from "../../pixel/hud";
import { isUnderDeck } from "../stage";
import type { LittleFireSim } from "../sim";
import { PULL_MOST, tripPull } from "../trip-camera";

export type CouchView = "whole" | "joined" | "split";
/** This copy's place: 0 is the first player, on the left. */
export interface Couch { side: 0 | 1; view: CouchView }

/** The joined camera pulls back this far (1 is the usual distance) before the screen splits, and joins again only once they are clearly closer. */
export const ZOOM_LEAST = 0.64, ZOOM_JOIN = 0.82;
/** The same for a cavern or a realm, where it splits at `PULL_MOST`; and how much higher than the other one may stand. */
const PULL_JOIN = 1.18, STEP_MOST = 24, STEP_JOIN = 15;
/** The screen stays as it is for at least this long (ticks), so running back and forth does not flicker. */
const HOLD = 90;
/** Space between a half's buttons and the middle of the screen, in game pixels. */
const MIDDLE = 5;

/** The two the camera is for: a hero whose player has left does not hold it back. */
const seated = (sim: LittleFireSim) => sim.players.filter(p => !p.mind).map(p => p.body);

/** The spot between the two, which the joined camera follows. */
export function middleOf(sim: LittleFireSim): { x: number; y: number; z: number; vx: number; vy: number } {
  const at = { x: 0, y: 0, z: 0, vx: 0, vy: 0 }, bodies = seated(sim);
  for (const body of bodies) for (const key of ["x", "y", "z", "vx", "vy"] as const) at[key] += body[key] / bodies.length;
  return at;
}

/** The nearest the camera can be with both heroes clear of the edges, and of the rows of buttons. `aspect` is the whole screen's. */
export function zoomFor(sim: LittleFireSim, aspect: number): number {
  const [a, b] = seated(sim);
  if (!a || !b) return 1;
  const across = Math.abs(a.x - b.x), away = Math.abs(a.y - b.y);
  return Math.min(1, 182 * aspect / Math.max(1, across), 150 / Math.max(1, away));
}

/** One copy's part in sharing the screen: it does as the app says, and the first player's says when to share it another way. */
export class CouchSeat {
  private held = 0;
  private asked: CouchView | null = null;

  /** `relayout`: the screen is shared another way, so everything on it has a new place. */
  constructor(private readonly sim: LittleFireSim, private readonly post: (wish: CouchWish) => void, private readonly relayout: () => void) {}

  hear(news: CouchNews): void {
    const { sim } = this;
    if (news.is === "waiting") sim.couchWaiting = news.button;
    else if (news.is === "knock") {
      const { felag } = sim;
      if (sim.couch || sim.state !== "title" || !felag || (felag.open && felag.screen !== "menu")) return;
      sim.attract?.wake();
      sim.showSettings = false;
      this.post({ type: "couch", do: "open" });
    } else {
      sim.couch = news.view ? { side: news.side, view: news.view } : null;
      this.asked = null;
      this.held = 0;
      this.relayout();
    }
  }

  /** Once a tick. `aspect`: the whole screen's width over its height. */
  step(aspect: number): void {
    const { sim } = this, { couch } = sim;
    if (!couch || couch.side) return;
    this.held++;
    const next = this.want(couch.view, aspect);
    // The way in and out of a run waits for nothing.
    if (next === couch.view || next === this.asked || (this.held < HOLD && next !== "whole" && couch.view !== "whole")) return;
    this.asked = next;
    this.post({ type: "couch", do: "view", view: next });
  }

  /** On a trip: too far apart for one camera. */
  private apart(split: boolean, aspect: number): boolean {
    const { sim } = this, [a, b] = seated(sim);
    return tripPull(sim, aspect) > (split ? PULL_JOIN : PULL_MOST) || Math.abs(a.z - b.z) > (split ? STEP_JOIN : STEP_MOST) ||
      // Only the first player is shown through a bridge overhead.
      (!!sim.stage && isUnderDeck(sim.stage, b));
  }

  private want(now: CouchView, aspect: number): CouchView {
    const { sim } = this;
    if (sim.state !== "play" || seated(sim).length < 2) return "whole";
    if (sim.cave || sim.realm) return this.apart(now === "split", aspect) ? "split" : "joined";
    return zoomFor(sim, aspect) < (now === "split" ? ZOOM_JOIN : ZOOM_LEAST) ? "split" : "joined";
  }
}

/** The margins of a player's half: the outer edge keeps the screen's own, the middle needs hardly any. */
export function halfHud(hud: PixelHud, { side, view }: Couch): PixelHud {
  if (view === "whole") return hud;
  return side ? { ...hud, left: MIDDLE, topLeft: MIDDLE, bottomLeft: MIDDLE } : { ...hud, right: MIDDLE, topRight: MIDDLE, bottomRight: MIDDLE };
}
