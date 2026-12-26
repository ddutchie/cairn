/**
 * A fellowship from the title screen to the last ember: finding players, choosing
 * heroes, and playing as host or guest. The app only carries text and says who is
 * there (`LinkNews`, `LinkWish`); everything else is decided here, so every kind of
 * app behaves the same.
 */
import type { LinkNews, LinkWish } from "../../bridge";
import { Autopilot } from "../autopilot";
import type { HeroClass } from "../models";
import type { LittleFireSim } from "../sim";
import { GuestGame } from "./guest";
import { HostGame, type Seat } from "./host";
import type { Link } from "./link";
import { GROUP_HEROES } from "./relay-log";

/** Apps with different numbers here would not understand each other, and are never matched. */
export const NET_VERSION = 1;
export { GROUP_HEROES };

const SECOND = 1000;
/** With two here, how long a third is waited for, and how long the last to come has to choose. */
export const WAIT_FOR_THIRD = 20 * SECOND, WAIT_FOR_LAST = 10 * SECOND;
/** A match nobody joins is a stale one: leave it and look again. */
const NOBODY_CAME = 10 * SECOND;
/** Game Center sometimes refuses for a moment, so a refusal is only believed the third time. */
const TRIES = 3, TRY_AGAIN = 4 * SECOND;
/** A device silent this long (asleep, or its app put away) is taken for gone; the others play on. */
export const GONE_QUIET = 15 * SECOND;
/** After a run, how long the rest have to answer once someone wants to try again. Whoever is still here then comes along. */
export const WAIT_FOR_AGAIN = 20 * SECOND;
const HELLO_EVERY = SECOND / 4, TELL_EVERY = 20 * SECOND;

export type Stage = "off" | "seeking" | "gathering" | "playing";

interface Lead {
  /** Everyone here, in the order they came: the hero each has, and whether they are ready. */
  seats: [id: string, hero: HeroClass | null, ready: boolean][];
  /** Milliseconds until the run begins without waiting further. After a run, `ready` and this are about the next. */
  left: number | null;
  /** The run has begun, from this seed. */
  seed?: number;
  /** How many this group has played before it. */
  run?: number;
}

interface Hello { v: number; rank: number; pick: HeroClass | null; ready: boolean; lead?: Lead;
  /** The number of the run this player wants next, when the last is over. */
  again?: number;
}

export interface Friend { id: string; hero: HeroClass | null; ready: boolean; me: boolean }

export class Fellowship {
  stage: Stage = "off";
  /** Why the last try ended, for the screen. */
  note = "";
  me = "";
  pick: HeroClass | null = null;
  ready = false;
  /** Milliseconds since this stage began. */
  get since(): number { return this.now() - this.stageAt; }

  private stageAt = 0;
  private tries = 0;
  private retryAt = 0;
  private readonly here = new Map<string, { hello: Hello | null }>();
  private inbox: [from: string, text: string][] = [];
  private lead: Lead | null = null;
  /** What this device has given out while it leads. */
  private readonly given = new Map<string, HeroClass>();
  private deadline: number | null = null;
  private counted = 0;
  private helloAt = 0;
  private game: HostGame | GuestGame | null = null;
  private tellAt = 0;
  private host = "";
  /** Runs this group has played before this one. */
  private run = 0;
  /** This player wants another run with the same group. */
  again = false;
  private savedRun: LittleFireSim["savedRun"] = null;
  private readonly simStep: () => void;
  /** Everyone's id, in the order of the players in the game. */
  private seats: string[] = [];
  /** A friend has made a quick call: which player, and which call. */
  called: (player: number, call: number) => void = () => {};

  /** `rank`: how well this device would host. The highest does; the group stays put when it is a tie. */
  constructor(private readonly sim: LittleFireSim, private readonly post: (wish: LinkWish) => void, private readonly rank: number,
    private readonly now: () => number, private readonly rollSeed: () => number = () => Math.floor(Math.random() * 0x7fffffff)) {
    this.simStep = sim.step.bind(sim);
    sim.step = () => this.step();
  }

  // ── What the player asks ───────────────────────────────────────────────────

  /** Look for others, or open the app's screen for calling friends. */
  seek(how: "find" | "invite" = "find"): void {
    if (this.stage !== "off") return;
    this.note = "";
    this.tries = 0;
    this.retryAt = 0;
    this.to("seeking");
    this.how = how;
    this.look();
  }
  private how: "find" | "invite" = "find";
  /** Whether this match is for friends alone, who come by its link. */
  get byLink(): boolean { return !!this.code && this.how === "invite"; }

  /** Go to a friend's match, from the link they gave. */
  join(code: string): void {
    if (this.stage !== "off") return;
    this.joining = code;
    this.seek("invite");
  }
  private joining = "";
  private look(): void {
    const { joining: code } = this;
    this.post({ type: "link", version: NET_VERSION, ...code ? { do: "join", code } : { do: this.how } });
  }

  share(): void { if (this.code) this.post({ type: "link", do: "share", code: this.code }); }
  /** Both players are at this screen: there is nobody to wait for, or to look for. */
  couch = false;
  /** Friends reach this match by its code. */
  code = "";
  /** The link to it has been given out. */
  shared = false;
  /** After a run at one screen, the last one's start may still be on its way here. */
  private stale = false;

  leave(note = ""): void {
    if (this.stage === "off") return;
    if (this.stage === "playing") { this.tell(); this.endGame(); }
    if (!this.helped) this.post({ type: "link", do: "leave" });
    this.forget();
    this.note = note;
    this.to("off");
  }

  /** A run at once, with a bot for each of `helpers` in place of friends: nobody is looked for. */
  playWithHelpers(helpers: readonly HeroClass[]): void {
    const { sim } = this;
    if (this.stage !== "off" || !GROUP_HEROES.includes(sim.heroClass)) return;
    this.note = "";
    this.helped = true;
    this.me = "me";
    this.begin(this.me, { seats: [sim.heroClass, ...helpers].map((hero, i) => [i ? `helper ${i}` : this.me, hero, true]), left: null, seed: this.rollSeed() });
  }
  /** The others in this run are all bots, and always were: there is no link. */
  helped = false;

  /** Ask for a hero; the one who leads says who has it. */
  choose(hero: HeroClass): void {
    if (this.stage !== "gathering" || this.pick === hero || !this.free(hero)) return;
    this.pick = hero;
    this.ready = false;
    this.helloAt = 0;
  }

  setReady(ready: boolean): void {
    if (this.stage !== "gathering" || !this.pick) return;
    this.ready = ready;
    this.helloAt = 0;
  }

  /** Whether a run is over and this group may have another. Two at one screen choose heroes again instead. */
  get ended(): boolean { return this.stage === "playing" && !this.couch && this.sim.state === "over"; }

  /** Ask for another run with everyone still here, or think better of it. */
  tryAgain(again: boolean): void {
    if (!this.ended) return;
    this.again = again;
    this.helloAt = 0;
  }

  /** Tell everyone one of the quick calls. A bot comes to the first two, HELP and COME HERE. */
  call(index: number): void {
    if (index < 2) for (const { mind } of this.sim.players) if (mind instanceof Autopilot) mind.summon();
    if (this.stage === "playing") for (const id of this.peers) this.send(id, `C${index}`, true);
  }

  // ── What the screen shows ──────────────────────────────────────────────────

  /** Whether nobody else has this hero. */
  free(hero: HeroClass): boolean { return !this.friends.some(f => !f.me && f.hero === hero); }

  /** Everyone in the group, this player among them. */
  get friends(): Friend[] {
    return (this.lead?.seats ?? [[this.me, this.pick, this.ready]]).map(([id, hero, ready]) => id === this.me
      ? { id, hero: this.pick, ready: this.ready, me: true } : { id, hero, ready, me: false });
  }

  /** For a log of a real match: how far ahead the host's word is, in ticks, and how long since anyone was heard. */
  get pulse(): string {
    const { sim, game } = this;
    const how = game instanceof GuestGame ? `guest, ${game.ahead} ticks in hand, corrected ${game.corrected.toFixed(1)} at most, quiet ${Math.round(this.now() - game.heardAt)} ms`
      : game ? `host, quiet ${[...this.here.keys()].map(id => Math.round(game.silence(id))).join("/")} ms` : `${this.friends.length} here`;
    return `${this.stage}: ${how}; day ${sim.day} ${sim.phase} tick ${sim.cycleTick}, ${sim.state}, fire ${Math.round(sim.fire.fuel)}, foes ${sim.enemies.length}, slain ${sim.foesSlain}, score ${sim.score}, heroes ${sim.players.map(p => `${p.heroClass} ${Math.round(p.body.hp)}hp ${p.body.wood}w at ${Math.round(p.body.x)},${Math.round(p.body.y)}`).join(" | ")}`;
  }

  /** Who wants another run, in the order of the players. A bot always does. */
  get willing(): boolean[] { return (this.lead?.seats ?? []).map(([id, , ready]) => id === this.me ? this.again : ready); }

  /** Whole seconds until the run begins, once there are two. */
  get countdown(): number | null { return this.lead?.left == null ? null : Math.ceil(this.lead.left / SECOND); }
  get hosting(): boolean { return this.game instanceof HostGame; }

  // ── The app's news ─────────────────────────────────────────────────────────

  hear(news: LinkNews): void {
    if (news.is === "got") {
      if (!this.here.has(news.from)) return;
      if (news.text[0] === "H") this.greet(news.from, news.text);
      else if (this.stage !== "playing") return;
      else if (news.text[0] === "C") {
        const player = this.seats.indexOf(news.from);
        if (player >= 0) this.called(player, Number(news.text.slice(1)));
      } else {
        // Whatever is still on its way from the group's last run is not about this one.
        const [, run = "0", text] = /^(?:R(\d+);)?([^]*)$/.exec(news.text)!;
        if (Number(run) === this.run) this.inbox.push([news.from, text]);
      }
      return;
    }
    // An invitation can be accepted at any time; anything else is about a search already given up.
    if (this.stage === "off" && news.is !== "found") return;
    switch (news.is) {
      case "found":
        // A run with bots gives way to an invitation, as a solo run does.
        if (this.stage === "playing") { if (!this.helped) return; this.leave(); }
        this.me = news.me;
        this.couch = !!news.couch;
        this.code = news.code ?? "";
        if (this.couch && this.sim.couch?.side) this.pick = null;
        else this.pick ??= GROUP_HEROES.includes(this.sim.heroClass) ? this.sim.heroClass : null;
        this.to("gathering");
        break;
      case "here":
        if (!this.here.has(news.id)) this.here.set(news.id, { hello: null });
        this.helloAt = 0;
        break;
      case "gone":
        this.here.delete(news.id);
        this.given.delete(news.id);
        if (this.couch && (this.stage !== "playing" || this.sim.state === "over")) this.leave();
        else if (this.stage === "playing") this.lost(news.id);
        else this.lead = null;
        break;
      case "shared": this.shared = true; break;
      case "refused":
        if (this.stage !== "seeking") return this.leave(news.why);
        if (!news.final && ++this.tries < TRIES) this.retryAt = this.now() + TRY_AGAIN;
        else this.leave(news.why);
        break;
    }
  }

  private greet(from: string, text: string): void {
    const hello = JSON.parse(text.slice(1)) as Hello, friend = this.here.get(from)!;
    if (hello.v !== NET_VERSION) return;
    friend.hello = hello;
    // The other player at this screen is done with the last run's score.
    if (this.couch && this.stage === "playing" && this.sim.state === "over" && hello.lead?.seed === undefined) this.regather();
    if (this.stage === "playing" && from === this.host && hello.lead?.seed !== undefined) {
      const { run = 0 } = hello.lead;
      if (run > this.run) this.begin(from, hello.lead);
      else if (run === this.run && this.ended) this.lead = hello.lead;
      return;
    }
    if (this.stage !== "gathering" || this.leader !== from || !hello.lead) return;
    this.lead = hello.lead;
    // Someone else was quicker to the hero this player asked for.
    if (hello.lead.seats.some(([id, hero]) => id !== this.me && hero === this.pick)) {
      this.pick = hello.lead.seats.find(([id]) => id === this.me)?.[1] ?? null;
      this.ready = false;
    }
    // At one screen the second player starts out with a hero in hand, as the first does.
    if (this.couch && !this.pick) this.pick = GROUP_HEROES.find(hero => this.free(hero))!;
    if (hello.lead.seed === undefined) { this.stale = false; return; }
    if (this.stale) return;
    if (hello.lead.seats.some(([id]) => id === this.me)) this.begin(from, hello.lead);
    else this.lookAgain();
  }

  // ── Gathering ──────────────────────────────────────────────────────────────

  /** The device that hosts, and gives out heroes until then: the best fit, and every device agrees which. */
  private get leader(): string {
    let best = this.me, rank = this.rank;
    for (const [id, { hello }] of this.here) {
      if (hello && (hello.rank > rank || (hello.rank === rank && id < best))) { best = id; rank = hello.rank; }
    }
    return best;
  }

  private step(): void {
    const now = this.now();
    if (this.stage === "seeking" && this.retryAt && now >= this.retryAt) {
      this.retryAt = 0;
      this.look();
    }
    if (this.stage === "gathering") {
      if (!this.here.size && this.since > NOBODY_CAME && !this.couch && !this.code) this.lookAgain();
      else if (this.leader === this.me) this.arrange(now);
    }
    if (this.ended && this.hosting) this.arrangeAgain(now);
    if (this.stage === "gathering" || this.hosting || this.ended) this.sayHello(now);
    const { game } = this;
    // Whoever closes the last screen, or was brought back to the title, has left.
    if (game && this.sim.state === "title") {
      if (this.couch) this.regather(); else this.leave();
      this.simStep();
    }
    else if (game instanceof HostGame) {
      const was = this.sim.state;
      game.step(this.simStep);
      if (now >= this.tellAt || this.sim.state !== was) this.tell();
      for (const id of this.peers) if (!this.couch && game.silence(id) > GONE_QUIET) { this.here.delete(id); this.lost(id); }
    } else if (game) {
      game.step();
      if (!this.couch && now - game.heardAt > GONE_QUIET) this.lost(this.host);
    }
    else this.simStep();
  }

  /** As leader: who has which hero, and when it begins. */
  private arrange(now: number): void {
    const all: [string, Pick<Hello, "pick" | "ready">][] = [[this.me, this], ...[...this.here].flatMap(([id, { hello }]) => hello ? [[id, hello] as [string, Hello]] : [])];
    const taken = (hero: HeroClass) => [...this.given.values()].includes(hero);
    for (const [id, { pick }] of all) {
      if (this.given.get(id) === pick) continue;
      if (!pick) this.given.delete(id);
      else if (GROUP_HEROES.includes(pick) && !taken(pick)) this.given.set(id, pick);
    }
    const seats: Lead["seats"] = all.slice(0, GROUP_HEROES.length).map(([id, { pick, ready }]) => {
      const hero = this.given.get(id) ?? null;
      return [id, hero, ready && !!hero && hero === pick];
    });
    if (seats.length !== this.counted && !this.couch) {
      if (seats.length < 2) this.deadline = null;
      else if (seats.length === GROUP_HEROES.length || this.deadline === null) this.deadline = now + (seats.length === GROUP_HEROES.length ? WAIT_FOR_LAST : WAIT_FOR_THIRD);
      this.counted = seats.length;
      if (seats.length === 2) this.post({ type: "link", do: "more", version: NET_VERSION });
    }
    // Someone who has not picked, or lost the race for a hero, holds nobody up past the deadline.
    const go = seats.length > 1 && (seats.every(([, , ready]) => ready) || (this.deadline !== null && now >= this.deadline));
    if (go) for (const seat of seats) if (!seat[1]) this.given.set(seat[0], seat[1] = GROUP_HEROES.find(h => !taken(h))!);
    this.lead = { seats, left: this.deadline === null ? null : Math.max(0, this.deadline - now) };
    // The hero this player asked for went to someone quicker.
    if (this.pick && this.given.get(this.me) !== this.pick) { this.pick = this.given.get(this.me) ?? null; this.ready = false; }
    if (go) {
      this.lead.seed = this.rollSeed();
      this.begin(this.me, this.lead);
    }
  }

  /** As host, once a run is over: who wants another, and when it begins. */
  private arrangeAgain(now: number): void {
    const next = this.run + 1, { lead } = this;
    if (!lead) return;
    const seats = lead.seats.map(([id, hero]): Lead["seats"][number] => [id, hero,
      id === this.me ? this.again : !this.here.has(id) || this.here.get(id)!.hello?.again === next]);
    const asked = seats.some(([id, , ready]) => ready && (id === this.me || this.here.has(id)));
    this.deadline = asked ? this.deadline ?? now + WAIT_FOR_AGAIN : null;
    this.lead = { ...lead, seats, left: this.deadline === null ? null : Math.max(0, this.deadline - now) };
    if (asked && (seats.every(([, , ready]) => ready) || now >= this.deadline!)) this.begin(this.me, { seats, left: null, seed: this.rollSeed(), run: next });
  }

  private sayHello(now: number): void {
    if (now < this.helloAt) return;
    this.helloAt = now + HELLO_EVERY;
    const { pick, ready, rank } = this, leads = this.stage === "playing" ? this.hosting : this.leader === this.me;
    const hello: Hello = { v: NET_VERSION, rank, pick, ready, ...this.again && this.ended && { again: this.run + 1 }, ...leads && this.lead && { lead: this.lead } };
    for (const id of this.here.keys()) this.send(id, `H${JSON.stringify(hello)}`, false);
  }

  /** Nobody came, or they began without us: back to the queue. */
  private lookAgain(): void {
    if (this.byLink) return this.leave("THEY SET OUT WITHOUT YOU");
    this.post({ type: "link", do: "leave" });
    this.forget();
    this.stage = "off";
    this.seek();
  }

  // ── Playing ────────────────────────────────────────────────────────────────

  /** The run `lead` tells of: the group's first, or another after one that is over. */
  private begin(host: string, lead: Lead): void {
    if (this.game) { this.tell(); this.endGame(); }
    const { sim } = this, { seats, run = 0 } = lead, seed = lead.seed!, mine = seats.findIndex(([id]) => id === this.me);
    this.savedRun = sim.ownRun;
    this.host = host;
    this.seats = seats.map(([id]) => id);
    this.inbox = [];
    this.tellAt = 0;
    this.run = run;
    this.again = false;
    this.deadline = null;
    this.helloAt = 0;
    // Nobody has answered about the run after this one.
    this.lead = { ...lead, seats: seats.map(([id, hero]) => [id, hero, false]), left: null };
    if (!this.helped && !run) this.post({ type: "link", do: "close" });
    this.to("playing");
    const clock = this.now;
    this.game = host === this.me
      ? new HostGame(sim, this.line, seed, seats.map(([id, heroClass]): Seat => ({ id, heroClass: heroClass! })), clock)
      : new GuestGame(sim, this.line, host, seed, seats.map(([, hero]) => hero!), mine, clock);
    // Nobody is behind these heroes: a run with bots, or friends who left in the last one.
    const bots = seats.flatMap(([id], i) => id === this.me || this.here.has(id) ? [] : [i]);
    if (!(this.game instanceof HostGame) || !bots.length) return;
    for (const i of bots) this.game.lose(this.seats[i], new Autopilot());
    sim["banner"](`${bots.map(i => sim.players[i].name).join(" AND ")} WALK${bots.length > 1 ? "" : "S"} WITH YOU`, "#ffd58c");
  }

  /** As host of a match with a code: how the run stands, for the meeting place's own count. */
  private tell(): void {
    const { sim } = this;
    if (!this.code || !this.hosting || (sim.state !== "play" && sim.state !== "over")) return;
    this.tellAt = this.now() + TELL_EVERY;
    this.post({ type: "link", do: "tell", game: { heroes: sim.players.map(p => p.heroClass), day: sim.day, slain: sim.foesSlain, score: Math.round(sim.score), direct: false, seats: this.seats, ...sim.state === "over" && { fell: sim.overFocus } } });
  }

  /** Someone's app closed or their connection broke. */
  private lost(id: string): void {
    if (id === this.host) this.leave("YOUR HOST HAS GONE");
    else if (this.game instanceof HostGame) this.game.lose(id, new Autopilot());
  }

  /** The solo run waiting on the title is as it was. */
  private endGame(): void {
    const { sim } = this;
    this.game?.end();
    this.game = null;
    sim.backToTitle(this.savedRun);
  }

  /** Two at one screen choose heroes again after a run, still together. */
  private regather(): void {
    this.endGame();
    this.lead = null;
    this.ready = false;
    this.host = "";
    this.stale = true;
    this.helloAt = 0;
    this.to("gathering");
  }

  private forget(): void {
    this.stale = this.again = false;
    this.run = 0;
    this.here.clear();
    this.given.clear();
    this.inbox = [];
    this.lead = null;
    this.deadline = null;
    this.counted = 0;
    this.ready = false;
    this.host = "";
    this.couch = this.helped = this.shared = false;
    this.code = this.joining = "";
  }

  private to(stage: Stage): void { this.stage = stage; this.stageAt = this.now(); }

  // ── The link the game plays over ───────────────────────────────────────────

  private get peers(): readonly string[] { return [...this.here.keys()]; }
  private send(to: string, text: string, sure: boolean): void { this.post({ type: "link", do: "send", to, text, sure }); }
  private readonly line: Link = {
    send: (to, text, sure) => this.send(to, this.run ? `R${this.run};${text}` : text, sure),
    receive: take => {
      const { inbox } = this;
      this.inbox = [];
      for (const [from, text] of inbox) take(from, text);
    },
  };
}
