/**
 * What a player sees and presses to play with friends: the way from the title to
 * the first log, and in play the quick calls and the way out. It works alike by
 * touch, keys, controller and Siri Remote. `Fellowship` does the rest;
 * `passes/hud/felag.ts` draws it.
 */
import { hudFrame } from "../../pixel/hud";
import { inRect, type Rect } from "../../pixel/ui";
import { HERO_SPECS, type HeroClass } from "../models";
import type { LittleFireSim } from "../sim";
import { GROUP_HEROES, type Fellowship } from "./session";

/** The quick calls. Their places in this list are what travels. */
export const CALLS = ["HELP", "COME HERE", "FIRE IS LOW", "GOING OUT", "THANKS"] as const;
/** Each call lies where a flick says it; the last is in the middle, on OK. */
const FLICKS = ["Up", "Left", "Down", "Right"] as const;
const LETTERS: Record<string, string> = { KeyW: "ArrowUp", KeyA: "ArrowLeft", KeyS: "ArrowDown", KeyD: "ArrowRight" };

const SECOND = 60;
/** How long a bubble stays, and how soon a player may call again. */
export const BUBBLE_TICKS = 5 * SECOND, CALL_AGAIN = SECOND;
/** Waited this long for anyone at all: offer a run alone. */
export const LONG_WAIT = 60 * SECOND;

/** A press meant for the fight that was just lost does not answer for what comes after it. */
const LET_GO = 40;

export interface FelagButton extends Rect { id: string; label: string }
export type FelagScreen = "closed" | "menu" | "helpers" | "wait" | "heroes" | "calls" | "again";

export class Felag {
  /** What each hero said last, by player id, and the tick it was said. */
  readonly bubbles = new Map<number, { text: string; at: number }>();
  /** Which button the keys and stick are on. */
  focus = 0;
  /** Leaving a run is asked twice. */
  sure = false;
  t = 0;

  private menu = false;
  private helpers = false;
  private calls = false;
  private stage: Fellowship["stage"] = "off";
  /** When the run ended, while its end is on the screen. */
  private endedAt: number | null = null;
  /** When this player began to wait with nobody else there. */
  private aloneAt = 0;
  private together = 1;
  private calledAt = -CALL_AGAIN;
  /** Keys held as the calls opened mean walking until they come up. */
  private readonly held = new Set<string>();

  constructor(private readonly sim: LittleFireSim, readonly fellowship: Fellowship) {
    const step = sim.step;
    sim.step = () => { this.step(); step(); };
    fellowship.called = (player, call) => {
      if (!CALLS[call]) return;
      this.bubbles.set(player, { text: CALLS[call], at: this.t });
      sim.events.push("panel");
    };
  }

  get screen(): FelagScreen {
    const { stage, friends } = this.fellowship;
    if (stage === "playing") return this.fellowship.ended ? "again" : this.calls ? "calls" : "closed";
    if (stage === "off") return !this.menu ? "closed" : this.helpers ? "helpers" : "menu";
    return friends.length > 1 ? "heroes" : "wait";
  }
  /** Whether it covers the title. */
  get open(): boolean { return !["closed", "calls", "again"].includes(this.screen); }
  /** Whether the quick calls are up. The world goes on behind them. */
  get calling(): boolean { return this.screen === "calls"; }
  get longWait(): boolean { return this.t - this.aloneAt > LONG_WAIT; }

  show(): void {
    this.menu = true;
    this.helpers = false;
    this.focus = 0;
    this.fellowship.note = "";
    this.sim.events.push("panel");
  }

  private step(): void {
    this.t++;
    const { sim, fellowship } = this, { stage } = fellowship;
    if (stage !== this.stage) {
      if (this.stage === "off") this.aloneAt = this.t;
      this.stage = stage;
      this.focus = 0;
      this.calls = this.sure = this.helpers = false;
      this.bubbles.clear();
      // Why it ended is told on the first screen.
      this.menu = stage !== "playing" && (this.menu || !!fellowship.note);
    }
    if (!fellowship.ended) this.endedAt = null;
    else if (this.endedAt === null) {
      this.endedAt = this.t;
      this.focus = 1;
      this.sure = false;
    }
    if (this.open) {
      sim.showSettings = false;
      // An invitation was accepted in the middle of a solo run, which waits on the title.
      if (stage !== "off" && sim.state !== "title") sim.backToTitle(sim.ownRun);
    }
    if (sim.state === "title" && sim.fire.lit !== this.open) {
      sim.fire.lit = this.open;
      sim.fire.fuel = sim.fire.maxFuel;
    }
    const count = fellowship.friends.length;
    if (count !== this.together) {
      if (stage === "gathering") sim.events.push(count > this.together ? "sting-wave" : "panel");
      if (count === 1) this.aloneAt = this.t;
      this.together = count;
    }
    if (sim.state !== "play") this.calls = false;
    for (const [player, { at }] of this.bubbles) if (this.t - at > BUBBLE_TICKS) this.bubbles.delete(player);
  }

  // ── Pressing ───────────────────────────────────────────────────────────────

  press(id: string): void {
    const { sim, fellowship } = this;
    if (id.startsWith("with:")) fellowship.playWithHelpers([id.slice(5) as HeroClass]);
    else if (id.startsWith("hero:")) fellowship.choose(id.slice(5) as HeroClass);
    else if (id.startsWith("call:")) this.call(Number(id.slice(5)));
    else switch (id) {
      case "find": case "invite": fellowship.seek(id); break;
      case "wait": this.aloneAt = this.t; break;
      case "ready": this.ready(); break;
      case "again": fellowship.tryAgain(!fellowship.again); break;
      case "share": fellowship.share(); break;
      case "back":
        if (this.helpers) this.showHelpers(false);
        else this.menu = this.calls = false;
        break;
      case "helpers":
        if (GROUP_HEROES.includes(sim.heroClass)) this.showHelpers(true);
        else fellowship.note = "THE HEARTH KEEPER WALKS ALONE";
        break;
      case "both": fellowship.playWithHelpers(this.others); break;
      case "leave": fellowship.leave(); break;
      case "alone":
        fellowship.leave();
        this.menu = false;
        // A run already waiting is offered by the title itself.
        if (!sim.savedRun) sim["requestNewRun"]();
        break;
      case "quit":
        if (this.sure) fellowship.leave();
        this.sure = !this.sure;
        break;
    }
    if (id !== "quit") this.sure = false;
    sim.events.push("select");
  }

  /** The heroes this player has not chosen on the title. */
  private get others(): HeroClass[] { return GROUP_HEROES.filter(hero => hero !== this.sim.heroClass); }

  private showHelpers(on: boolean): void {
    this.helpers = on;
    this.focus = 0;
    this.fellowship.note = "";
  }

  private ready(): void {
    const { fellowship } = this;
    if (fellowship.pick) fellowship.setReady(!fellowship.ready);
    else fellowship.choose(GROUP_HEROES.find(hero => fellowship.free(hero))!);
  }

  private call(index: number): void {
    this.calls = false;
    if (this.t - this.calledAt < CALL_AGAIN) return;
    this.calledAt = this.t;
    this.bubbles.set(this.sim.local.id, { text: CALLS[index], at: this.t });
    this.fellowship.call(index);
  }

  /** Put the quick calls up. */
  callOut(): void {
    const { sim } = this;
    this.calls = true;
    this.sure = false;
    this.held.clear();
    for (const key of sim["keys"]) this.held.add(key);
    // A stick already pushed must come back before it says anything.
    const { stick, stickNav } = sim as unknown as Record<"stick" | "stickNav", { x: number; y: number }>;
    stickNav.x = Math.sign(stick.x);
    stickNav.y = Math.sign(stick.y);
    sim["clearMovementInput"]();
    sim.events.push("panel");
  }

  /** The key that puts the calls up: V, the left trigger, or BACK on the remote. */
  opens(code: string): boolean {
    return this.fellowship.stage === "playing" && (code === "KeyV" || (code === "Escape" && this.sim.controllerMode === "remote"));
  }

  /** True when the key was for these screens. */
  key(code: string, isDown: boolean): boolean {
    const { screen } = this;
    if (screen === "closed" || (screen === "again" && this.sim.showSettings)) return false;
    if (!isDown) { this.held.delete(code); return true; }
    if (this.held.has(code)) return true;
    const way = LETTERS[code] ?? code, ok = code === "Space" || code === "Enter";
    if (screen === "calls") {
      const flick = FLICKS.findIndex(side => way === `Arrow${side}`);
      if (flick >= 0) this.press(`call:${flick}`);
      else if (ok) this.press(`call:${FLICKS.length}`);
      else if (code === "Escape" || code === "KeyV") this.press("back");
      else if (code === (this.sim.controllerMode === "remote" ? "KeyC" : "KeyE")) this.press("quit");
      return true;
    }
    if (screen === "again") {
      if (code === "Escape") return false;
      if (!this.answering) return true;
    }
    if (code === "Escape") { this.press(screen === "menu" || screen === "helpers" ? "back" : "leave"); return true; }
    const step = way === "ArrowLeft" || way === "ArrowUp" ? -1 : way === "ArrowRight" || way === "ArrowDown" ? 1 : 0;
    if (screen === "heroes") {
      if (step && (way === "ArrowLeft" || way === "ArrowRight")) this.nextHero(step);
      else if (ok) this.press("ready");
      return true;
    }
    const { buttons } = this;
    if (step) {
      this.focus = (this.focus + step + buttons.length) % buttons.length;
      this.sim.events.push("select");
    } else if (ok) this.press(buttons[Math.min(this.focus, buttons.length - 1)].id);
    return true;
  }

  /** Whether the end has been up long enough for a press to be about it. */
  private get answering(): boolean { return this.endedAt !== null && this.t - this.endedAt > LET_GO; }

  private nextHero(step: number): void {
    const { fellowship } = this, n = GROUP_HEROES.length;
    let at = fellowship.pick ? GROUP_HEROES.indexOf(fellowship.pick) : step > 0 ? -1 : n;
    for (let i = 0; i < n; i++) {
      at = (at + step + n) % n;
      if (GROUP_HEROES[at] !== fellowship.pick && fellowship.free(GROUP_HEROES[at])) return this.press(`hero:${GROUP_HEROES[at]}`);
    }
  }

  /** True when the touch was for these screens, or for the button that puts the calls up. */
  down(x: number, y: number): boolean {
    const { screen, sim } = this;
    if (screen === "closed") {
      if (!this.callable || !inRect(this.callButton, x, y, 2)) return false;
      this.callOut();
      return true;
    }
    if (screen === "again" && sim.showSettings) return false;
    if (screen === "again" && !this.answering) return true;
    const hit = this.buttons.find(button => inRect(button, x, y, 1));
    if (hit) this.press(hit.id);
    else if (screen === "calls") { this.calls = false; sim.events.push("panel"); }
    return true;
  }

  // ── Where things lie ───────────────────────────────────────────────────────

  /** Whether the button for the calls shows: in a run together, with no other panel up. */
  get callable(): boolean {
    const { sim } = this;
    return this.fellowship.stage === "playing" && sim.state === "play" && !sim["hasModalOpen"] && !sim["realmSystem"].helBargainOpen;
  }

  /** Over the buttons at the left: HERO, and the way out in a cavern. */
  get callButton(): Rect {
    const { sim } = this, under = sim.controllerMode === "remote" ? sim.realmSheetButtonRect() : sim.cave ? sim.caveExitButtonRect() : sim.realm ? sim.realmSheetButtonRect() : sim.sheetButtonRect();
    return { x: under.x, y: under.y - under.h - 2, w: Math.max(under.w, 40), h: under.h };
  }

  /** The quick calls' panel; while gathering, the clear column the words and buttons keep to, fire and all. */
  get panel(): Rect {
    const { sim } = this, { content, top, bottom } = hudFrame(sim.hud, sim.W, sim.H), calls = this.screen === "calls";
    const w = Math.min(calls ? 212 : 260, content.rx - content.lx - 8), x = Math.round(content.cx - w / 2);
    return calls ? { x, y: Math.round((sim.H - 96) / 2 + sim.H * 0.12), w, h: 96 } : { x, y: top.y + 4, w, h: bottom.y - top.y - 6 };
  }
  /** Where each hero's place is shown while waiting, over the buttons. */
  get seatsY(): number { return this.buttons[0].y - 34; }

  get buttons(): FelagButton[] {
    const { panel, screen, fellowship } = this, { x, y, w, h } = panel, cx = x + w / 2, bottom = y + h - 8;
    if (screen === "calls") {
      const bw = Math.floor((w - 16) / 3), left = x + 4, middle = left + bw + 4, right = middle + bw + 4;
      // The two with nothing beside them are wide enough for their words on any screen.
      const wide = Math.max(bw, 64), alone = Math.round(cx - wide / 2);
      const at = [[alone, 0, wide], [left, 1, bw], [alone, 2, wide], [right, 1, bw], [middle, 1, bw]];
      return [
        ...CALLS.map((label, i) => ({ id: `call:${i}`, label, x: at[i][0], y: y + 5 + at[i][1] * 22, w: at[i][2], h: 19 })),
        { id: "quit", label: !this.sure ? "LEAVE THE GROUP" : fellowship.helped ? "SURE? THE RUN ENDS" : fellowship.hosting ? "SURE? IT ENDS FOR ALL" : "SURE? THEY GO ON", x: x + 24, y: y + h - 21, w: w - 48, h: 16 },
      ];
    }
    if (screen === "again") {
      const { x: left, y: top, w: across, h: high } = this.sim.retryButtonRect(), out = 46;
      return [
        { id: "quit", label: this.sure ? "SURE?" : "LEAVE", x: left, y: top, w: out, h: high },
        { id: "again", label: fellowship.again ? "NOT YET" : "TRY AGAIN", x: left + out + 6, y: top, w: across - out - 6, h: high },
      ];
    }
    const row = (...of: [id: string, label: string][]): FelagButton[] => {
      const bw = Math.min(100, Math.floor((w - 16 - 6 * (of.length - 1)) / of.length));
      const from = Math.round(cx - (bw * of.length + 6 * (of.length - 1)) / 2);
      return of.map(([id, label], i) => ({ id, label, x: from + i * (bw + 6), y: bottom - 20, w: bw, h: 20 }));
    };
    if (screen === "menu" || screen === "helpers") {
      const list: [string, string][] = screen === "menu" ? [["find", "FIND PLAYERS"], ["invite", "INVITE FRIENDS"], ["helpers", "PLAY WITH A BOT"], ["back", "BACK"]]
        : [...this.others.map((hero): [string, string] => [`with:${hero}`, `A ${HERO_SPECS[hero].name}`]), ["both", "BOTH"], ["back", "BACK"]];
      return list.map(([id, label], i) => ({ id, label, x: Math.round(cx - 60), y: bottom - 95 + i * 25, w: 120, h: 20 }));
    }
    if (screen === "wait" && fellowship.byLink) return row(["share", fellowship.shared ? "LINK COPIED" : "COPY LINK"], ["leave", "LEAVE"]);
    if (screen === "wait") return this.longWait ? row(["wait", "KEEP WAITING"], ["alone", "PLAY ALONE"]) : row(["leave", "LEAVE"]);
    if (screen !== "heroes") return [];
    const bw = Math.min(68, Math.floor((w - 24) / 3)), from = Math.round(cx - (bw * 3 + 8) / 2);
    return [
      ...GROUP_HEROES.map((id, i) => ({ id: `hero:${id}`, label: "", x: from + i * (bw + 4), y: bottom - 88, w: bw, h: 60 })),
      ...row(["leave", "LEAVE"], ["ready", !fellowship.pick ? "PICK A HERO" : fellowship.ready ? "NOT YET" : "READY"]),
    ];
  }
}
