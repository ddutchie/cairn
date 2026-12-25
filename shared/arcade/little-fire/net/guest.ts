/**
 * A group's game on a friend's device. The world here is a copy, kept a moment
 * behind the host's so there is always something to move towards; only this
 * player's own hero moves at once, and is drawn gently to where the host says
 * it is. Whatever the player does to the world is asked of the host.
 */
import type { HeroClass } from "../models";
import type { Player, PlayerNews } from "../player";
import type { FoeShot, LittleFireEvent, LittleFireSim, StoryCard } from "../sim";
import { flyFoeShot } from "../systems/projectiles";
import type { OathId } from "../oaths";
import { SureChannel, type Link } from "./link";
import { Mirror } from "./mirror";
import type { OrderMessage, OrderName } from "./orders";
import { BOARD, NET_EVERY, PLAYER, placeOf, ROOTS, seatPlayers, type Board, type MovesMessage, type StateMessage, type Steer, type Tap } from "./state";

/** Inputs in each message, so one that is lost is in the next few. */
const SENT_AGAIN = 12;
/** How far off the host's word a hero may be before it is set there outright. */
const SNAP = 48;
/** A step longer than this between two messages is a jump, not a walk. */
const JUMP = 40;
/** The least and most ticks in hand the playback aims for. */
const SLACK_LEAST = 1, SLACK_MOST = 3;
const SLACK_WINDOW = 90;
/** Behind by this much (the app was asleep), catch up at once. */
const FAR_BEHIND = 180;
/** Pressing twice in this many ticks asks once. */
const ASK_ONCE = 15;

type Spot = [tick: number, x: number, y: number, z: number, yaw: number, walk: number];
type Walker = { x: number; y: number; z: number; yaw: number; walkPhase?: number };

/** Where something was, a few messages back. */
class Track {
  private spots: Spot[] = [];

  add(spot: Spot): void {
    const last = this.spots.at(-1);
    if (last && spot[0] <= last[0]) return;
    // It stood still, unsaid, until just before this.
    if (last && spot[0] - last[0] > NET_EVERY * 3) this.spots = [[spot[0] - NET_EVERY, ...last.slice(1)] as unknown as Spot];
    this.spots.push(spot);
    if (this.spots.length > 12) this.spots.shift();
  }

  get newest(): Spot | undefined { return this.spots.at(-1); }

  /** Put `of` where it was at `tick`. */
  place(of: Walker, tick: number): void {
    const { spots } = this;
    while (spots.length > 2 && spots[1][0] <= tick) spots.shift();
    const [a, b = a] = spots;
    if (!a) return;
    let u = b === a ? 1 : Math.min(1, Math.max(0, (tick - a[0]) / (b[0] - a[0])));
    if (Math.hypot(b[1] - a[1], b[2] - a[2]) > JUMP) u = u < 1 ? 0 : 1;
    of.x = a[1] + (b[1] - a[1]) * u;
    of.y = a[2] + (b[2] - a[2]) * u;
    of.z = a[3] + (b[3] - a[3]) * u;
    const turn = b[4] - a[4];
    of.yaw = a[4] + Math.atan2(Math.sin(turn), Math.cos(turn)) * u;
    if (of.walkPhase !== undefined) of.walkPhase = a[5] + (b[5] - a[5]) * u;
  }
}

export class GuestGame {
  /** The host's tick that is on this screen. */
  tick = 0;
  private readonly me: Player;
  private readonly channel: SureChannel;
  private readonly mirror: Mirror;
  private readonly due: StateMessage[] = [];
  private started = false;
  /** The newest tick a quick message has told of. */
  private newest = 0;
  private slack: number[] = [];
  private readonly heroes = new Map<number, Track>();
  private readonly foes = new Map<number, Track>();
  private readonly penguins = new Map<number, Track>();
  /** The place's first tick: anything older is about somewhere else. */
  private since = 0;

  private board: Board = { card: null, oaths: null, votes: [], ask: null, gone: [] };
  private card: StoryCard | null = null;
  private oaths: readonly string[] | null = null;
  /** This player as the host has them; the hero on screen takes all but where it stands. */
  private readonly truth: { body: Record<string, number | boolean> } & Record<string, unknown> = { body: {} };

  private n = 0;
  private steer: Steer = [0, 0, 1];
  private readonly steers: Steer[] = [];
  private path: { n: number; x: number; y: number }[] = [];
  private used: MovesMessage["used"][number] | null = null;
  private swing = 0;
  private knocked = 0;
  private asked = { what: "", at: -ASK_ONCE };
  private frame = 0;
  heardAt: number;
  /** The most the host has had to move this player's hero since last asked. */
  private worst = 0;
  get corrected(): number { const { worst } = this; this.worst = 0; return worst; }
  get ahead(): number { return this.newest - this.tick; }
  private ended = false;

  constructor(private readonly sim: LittleFireSim, private readonly link: Link, private readonly host: string,
    seed: number, classes: readonly HeroClass[], seat: number, private readonly now: () => number) {
    seatPlayers(sim, seed, classes, seat);
    this.me = sim.local;
    this.heardAt = now();
    this.mirror = new Mirror(id => sim.enemies.find(e => e.id === id));
    this.channel = new SureChannel((frame, sure) => link.send(host, frame, sure), text => { this.due.push(JSON.parse(text) as StateMessage); });
    this.askInstead();
  }

  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const undo of this.undo) undo();
  }

  // ── A tick ─────────────────────────────────────────────────────────────────

  step(): void {
    const { sim } = this, now = this.now();
    this.frame++;
    this.link.receive((from, text) => {
      if (from !== this.host) return;
      this.heardAt = now;
      if (!this.channel.take(text, now) && text[0] === "F") this.takeMoves(JSON.parse(text.slice(1)) as MovesMessage);
    });
    if (!this.started && this.due.length) { this.started = true; this.tick = this.due[0].tick - 1; }
    if (this.started) for (let ticks = this.pace(); ticks > 0; ticks--) this.advance();
    sim["stepScreen"]();
    sim["wandererSystem"].stepBabble();
    if (sim.state === "play") {
      this.placeAll();
      this.moveMe();
      this.showAround();
    }
    if (this.frame % 2 === 0) this.link.send(this.host, `I${JSON.stringify([this.n, this.steers])}`, false);
    this.channel.step(now);
  }

  /** How many ticks the screen goes on by: one, unless messages come sooner or later than they did. */
  private pace(): number {
    const ahead = this.newest - this.tick;
    if (ahead > FAR_BEHIND) return ahead - NET_EVERY;
    this.slack.push(ahead);
    if (this.slack.length > SLACK_WINDOW) this.slack.shift();
    if (ahead <= 0) return 0;
    if (this.frame % 15 || this.slack.length < SLACK_WINDOW / 3) return 1;
    const least = Math.min(...this.slack);
    if (least >= SLACK_LEAST && least <= SLACK_MOST) return 1;
    const by = least > SLACK_MOST ? 1 : -1;
    this.slack = this.slack.map(s => s - by);
    return 1 + by;
  }

  private advance(): void {
    const { sim } = this;
    this.tick++;
    this.mirror.step();
    while (this.due.length && this.due[0].tick <= this.tick) this.apply(this.due.shift()!);
    for (let i = sim.foeShots.length - 1; i >= 0; i--) if (flyFoeShot(sim.foeShots[i])) sim.foeShots.splice(i, 1);
  }

  private takeMoves(moves: MovesMessage): void {
    if (moves.tick < this.since) return;
    const follow = (tracks: Map<number, Track>, id: number, spot: Spot) => {
      let track = tracks.get(id);
      if (!track) tracks.set(id, track = new Track());
      track.add(spot);
    };
    moves.heroes.forEach(([x, y, z, yaw, walk], id) => follow(this.heroes, id, [moves.tick, x, y, z, yaw, walk]));
    for (const [told, tracks] of [[moves.foes, this.foes], [moves.penguins, this.penguins]] as const) {
      for (let i = 0; i < told.length; i += 5) follow(tracks, told[i], [moves.tick, told[i + 1], told[i + 2], told[i + 3], told[i + 4], 0]);
    }
    if (moves.tick <= this.newest) return;
    this.newest = moves.tick;
    const used = moves.used[this.me.id];
    if (!used) return;
    this.used = used;
    const [, , , yaw, swing, knocked] = used, { body } = this.me;
    // A new swing, turned the way the hero struck.
    if (swing > this.swing) { if (!this.steer[0] && !this.steer[1]) body.yaw = yaw; this.swing = swing; }
    this.knocked = knocked;
  }

  // ── The host's word ────────────────────────────────────────────────────────

  private apply(message: StateMessage): void {
    const { sim } = this, ago = this.tick - message.tick;
    if (message.place) this.goTo(message.place, message.tick);
    if (message.ground && sim.stage) {
      const { stage } = sim, { collapses, z, bare } = message.ground;
      for (const [key, height] of z) { const cell = stage.world.floor.get(key); if (cell) cell.z = height; }
      if (bare) stage.bare = new Set(bare);
      stage.collapses = collapses;
      sim["stageSystem"].resetRoutes();
    }
    for (const { name, of, rule } of ROOTS) {
      const change = message.roots?.[name], piece = change && of(sim);
      if (piece) this.mirror.apply(piece, change, rule, ago);
    }
    for (const player of sim.players) {
      const change = message.players?.[player.id];
      if (change) this.mirror.apply(player === this.me ? this.truth : player, change, PLAYER, ago);
    }
    if (message.board) { this.mirror.apply(this.board, message.board, BOARD, ago); this.readBoard(); }
    for (const tap of message.taps ?? []) this.see(tap);
  }

  /** Everyone has gone somewhere else: build it here from the same seed. */
  private goTo({ to, at }: NonNullable<StateMessage["place"]>, tick: number): void {
    const { sim } = this, caves = sim["caveMode"], realms = sim["realmSystem"];
    this.mirror.reset();
    if (placeOf(sim) !== to) {
      if (sim.cave) sim.leaveCave();
      if (to === "cave") caves.goUnder();
      else if (to === "camp") realms.follow("bifrost", false);
      else if (to !== "valley") realms.follow(to, true);
      else if (sim.realm) realms.stepOut();
    }
    sim.cameraCut++;
    this.since = tick;
    for (const tracks of [this.heroes, this.foes, this.penguins]) tracks.clear();
    sim.players.forEach(({ body }, i) => { [body.x, body.y, body.z, body.yaw] = at[i]; });
    this.path = [];
    this.me.moveTarget = null;
  }

  private readBoard(): void {
    const { sim, board } = this;
    if (board.card !== this.card) {
      this.card = board.card;
      if (this.card) sim["openStoryCard"](this.card);
      else if (sim.storyCard?.kind !== "lore") sim.storyCard = null;
    }
    if (board.oaths !== this.oaths) {
      this.oaths = board.oaths;
      sim.oathChoices = board.oaths as OathId[] | null;
      sim.oathFocus = -1;
      sim.oathOfferAt = sim.t;
      if (this.oaths) sim["clearMovementInput"]();
    }
    for (const id of board.gone) sim.players[id].mind ??= { tick: () => {} };
    sim.votes.clear();
    for (const [id, choice] of board.votes) sim.votes.set(id, choice);
  }

  /** Something that happened over there. */
  private see([kind, ...args]: Tap): void {
    const { sim } = this, { body } = this.me, sound = sim["soundSystem"], sparks = sim["particleSystem"];
    switch (kind) {
      case "event": sim.events.push(args[0] as LittleFireEvent); break;
      case "own": if (args[0] === this.me.id) sim.events.push(args[1] as LittleFireEvent); break;
      case "from": if (args[4] !== this.me.id) sim["hearFrom"](args[0] as LittleFireEvent, args[1] as HeroClass, { x: args[2] as number, y: args[3] as number }); break;
      case "sound": sound.soundAt(args[0] as never, { x: args[1] as number, y: args[2] as number }, args[3] as number); break;
      case "strike": sound.strike(args[0] as number, args[1] as number); break;
      case "banner": sim["banner"](args[0] as string, args[1] as string | undefined); break;
      case "story": sim.tellStory(args[0] as string); break;
      case "burst": sparks.spawnBurst(...args as Parameters<typeof sparks.spawnBurst>); break;
      case "dust": sparks.spawnDust(...args as Parameters<typeof sparks.spawnDust>); break;
      case "leap": sparks.leap(...args as Parameters<typeof sparks.leap>); break;
      case "dash": {
        const friend = sim.players[args[0] as number];
        if (friend !== this.me) sparks.spawnBurst(friend.body.x, friend.body.y, friend.body.z + 2, sim.cave ? "#a8d7ff" : "#fff2a0", 8);
        break;
      }
      case "shake":
        if (!sim.calm && Math.hypot(body.x - (args[1] as number), body.y - (args[2] as number)) <= 160) sim.shake = Math.max(sim.shake, args[0] as number);
        break;
      case "news": if (args[0] === this.me.id) sim["tell"](args[1] as PlayerNews); break;
      case "over":
        [sim.bannerText, sim.bannerColor] = args as [string, string];
        sim.overAt = sim.t;
        sim["clearMovementInput"]();
        break;
      case "deaths":
        sim.deaths.push(args[0] as never);
        if (sim.deaths.length > 16) sim.deaths.shift();
        break;
      case "foeShots": sim.foeShots.push(args[0] as FoeShot); break;
      case "pops": case "scorches": case "shockwaves": case "skyBolts": (sim[kind] as object[]).push(args[0] as object); break;
    }
  }

  // ── Who stands where ───────────────────────────────────────────────────────

  private placeAll(): void {
    const { sim, tick } = this;
    const follow = (tracks: Map<number, Track>, things: readonly (Walker & { id: number })[]) => {
      for (const thing of things) tracks.get(thing.id)?.place(thing, tick);
      if (tracks.size > things.length * 2 + 8) {
        const here = new Set(things.map(({ id }) => id));
        for (const [id, track] of tracks) if (!here.has(id) && (track.newest?.[0] ?? 0) < tick - 120) tracks.delete(id);
      }
    };
    follow(this.foes, sim.enemies);
    follow(this.penguins, sim.penguins);
    for (const player of sim.players) {
      if (player === this.me) continue;
      const { body } = player, was = Math.floor(body.walkPhase / Math.PI);
      this.heroes.get(player.id)?.place(body, tick);
      if (Math.floor(body.walkPhase / Math.PI) > was) sim.asPlayer(player, () => this.footfall());
    }
    const { ask } = this.board;
    sim.trips.ask = ask && { ...ask, by: sim.players[ask.by], yes: new Set(ask.yes.map(id => sim.players[id])) };
  }

  private footfall(): void {
    const { sim } = this, spray = sim["soundSystem"].stepSound();
    if (spray) sim["particleSystem"].footSpray(sim.hero, spray);
  }

  /** Nobody walks while a card or an oath holds the world, or through the fade of a fall. */
  private get worldHeld(): boolean { return !!this.board.card || !!this.board.oaths || this.sim.heroFalling; }

  private moveMe(): void {
    const { sim, me } = this, { body } = me;
    const { body: told, ...rest } = this.truth;
    if (this.swing > 0) this.swing--;
    if (this.knocked > 0) this.knocked--;
    /** All but where the hero stands and how it dashes is the host's to say. */
    const hear = () => {
      const { dashTimer, dashCd, knockdownTimer } = body;
      Object.assign(me, rest);
      Object.assign(body, told, { dashTimer, dashCd, swingTimer: this.swing, knockdownTimer: Math.max(this.knocked, sim.heroFalling ? knockdownTimer : 0) });
    };
    hear();

    this.n++;
    this.steer = [0, 0, this.steer[2], ...this.steer[3] ? [this.steer[3]] as const : []] as Steer;
    const led = body.knockdownTimer > 0 || me.fallen > 0 || !!me.dropHop || (!!sim.cave && sim["caveMode"].heroHeld);
    if (led) this.beLed();
    else if (!this.worldHeld && this.since < this.newest) {
      const far = sim.furthestDist;
      if (sim.realm) sim["stepRealmHero"]();
      else sim["stepHero"]();
      sim.furthestDist = far;
      hear();
      this.path.push({ n: this.n, x: body.x, y: body.y });
      this.settle();
    }
    this.steers.push(this.steer);
    if (this.steers.length > SENT_AGAIN) this.steers.shift();
    this.steer = [0, 0, 1];
  }

  /** Thrown, fallen or hopping down a ledge: the host says where. */
  private beLed(): void {
    const { body } = this.me, spot = this.heroes.get(this.me.id)?.newest;
    this.path = [];
    this.me.moveTarget = null;
    if (!spot) return;
    const near = Math.hypot(spot[1] - body.x, spot[2] - body.y) > SNAP * 2 ? 1 : 0.35;
    body.x += (spot[1] - body.x) * near;
    body.y += (spot[2] - body.y) * near;
    body.z += (spot[3] - body.z) * near;
  }

  /** Compare where the host put the hero with where it stood here after the same input, and make up the difference bit by bit. */
  private settle(): void {
    const { used, sim } = this, { body } = this.me;
    if (!used) return;
    this.used = null;
    const [n, x, y] = used, then = this.path.find(p => p.n === n);
    if (!then) return;
    this.path = this.path.filter(p => p.n > n);
    const dx = x - then.x, dy = y - then.y, off = Math.hypot(dx, dy);
    this.worst = Math.max(this.worst, off);
    if (off < 0.05) return;
    const share = off > SNAP ? 1 : Math.min(0.6, Math.max(0.15, off / 24));
    if (off > SNAP * 3) sim.cameraCut++;
    body.x += dx * share;
    body.y += dy * share;
    body.z = sim["surfaceZ"](body.x, body.y, body.z);
    for (const p of this.path) { p.x += dx * share; p.y += dy * share; }
  }

  // ── What a device shows and sounds for itself ──────────────────────────────

  private showAround(): void {
    const { sim } = this, sound = sim["soundSystem"], sparks = sim["particleSystem"], { t } = sim;
    if (sim.storyCard) sim["stepStoryScroll"]();
    if (!sim.calm && (t & 1) === 0) for (const shot of sim.projectiles) if (shot.cls === "magic") sparks.shotSpark(shot);
    if (!this.worldHeld) {
      if (!sim.stage && !sim.realm) {
        sim["stepFog"]();
        this.showValley(t);
      }
      sound.stepEnemyCall();
      if (!sim.realm) sound.stepSoundscape();
      sound.stepWarnings();
    }
    sim["stepAmbientFx"]();
  }

  /** The valley's fires, smoke and drifting things near the hero. */
  private showValley(t: number): void {
    const { sim } = this, sparks = sim["particleSystem"], { hero, fire } = sim;
    const near = (x: number, y: number, reach: number) => Math.hypot(hero.x - x, hero.y - y) < reach;
    if (fire.lit && (t & 1) === 0) sparks.hearthEmber();
    if (fire.lit) sparks.hearthSmoke();
    if ((t & 7) === 0) for (const camp of sim.npcs) if (near(camp.fireX, camp.fireY, 280)) sparks.campEmber(camp);
    if ((t & 5) === 0) for (const torch of sim.torches) if (near(torch.x, torch.y, 260)) sparks.torchEmber(torch);
    sparks.drift();
    sim["villageSystem"].smoke();
  }

  // ── Asking the host ────────────────────────────────────────────────────────

  private readonly undo: (() => void)[] = [];

  private replace<T extends object>(of: T, methods: Record<string, (...args: never[]) => unknown>): void {
    Object.assign(of, methods);
    this.undo.push(() => { for (const name in methods) delete (of as Record<string, unknown>)[name]; });
  }

  private ask(name: OrderName, ...args: unknown[]): boolean {
    const what = JSON.stringify([name, args]);
    if (name !== "strike" && this.asked.what === what && this.frame - this.asked.at < ASK_ONCE) return true;
    this.asked = { what, at: this.frame };
    this.channel.send(JSON.stringify({ n: this.n, name, args } satisfies OrderMessage));
    return true;
  }

  private askInstead(): void {
    const { sim } = this, realms = sim["realmSystem"];
    const dash = sim.dashHero.bind(sim), dismiss = sim.dismissStoryCard.bind(sim), steer = sim["resolveHeroMoveInput"].bind(sim);
    this.replace(sim, {
      enterCave: () => sim.canEnterCave && this.ask("enterCave"),
      climbWorldTree: () => sim.canClimb && this.ask("climb"),
      openCaveExitConfirm: () => this.ask("turnBack"),
      takeLastWay: () => (sim.canEnterHelheimFromCave || sim.canClimbOut) && this.ask("lastWay"),
      feedFire: () => sim.canFeedFire && this.ask("feed"),
      placeTorch: () => sim.canPlaceTorch && this.ask("torch"),
      buildWindbreak: () => sim.promptWindbreak && this.ask("windbreak"),
      claimEdgeEvent: () => !!sim.nearbyEdgeEvent && this.ask("boon"),
      performAction: (x?: number, y?: number) => sim.state === "play" && sim.hero.knockdownTimer <= 0 && this.ask("strike", x, y),
      equipItem: (item: string) => sim.ownedEquipment.includes(item as never) && this.ask("equip", item),
      chooseCaveReward: (index: number) => index >= 0 && this.ask("reward", index),
      swearOath: (index: number) => {
        if (!sim.oathChoices) return;
        sim.votes.set(this.me.id, index);
        this.ask("oath", index);
      },
      dismissStoryCard: () => {
        if (sim.storyCard?.kind === "lore") return dismiss();
        if (!sim.storyCardReady) return false;
        sim.votes.set(this.me.id, 0);
        return this.ask("ready");
      },
      dashHero: (x?: number, y?: number) => {
        if (this.worldHeld || !dash(x, y)) return false;
        const { dashVx, dashVy } = this.me.body, speed = Math.hypot(dashVx, dashVy) || 1;
        this.steer = [0, 0, this.steer[2], [dashVx / speed, dashVy / speed]];
        return true;
      },
      // The hero strikes by itself on the host.
      tryHeroAutoAttack: () => {},
      resolveHeroMoveInput: () => {
        const { mx, my, dragging } = steer(), size = Math.max(1, Math.hypot(mx, my));
        const x = Math.round(mx / size * 100), y = Math.round(my / size * 100);
        this.steer = [x, y, dragging ? 1 : 0, ...this.steer.slice(3)] as unknown as Steer;
        return { mx: x / 100, my: y / 100, dragging };
      },
    });
    this.replace(sim.trips, { answer: (yes: boolean) => !!this.board.ask && this.ask("answer", yes) });
    this.replace(realms, {
      interact: () => !!sim.realm && this.ask("use"),
      returnShare: () => realms.canReturnShare && this.ask("share"),
      chooseHelBargain: (choice: string) => this.ask("hel", choice),
    });
    this.replace(sim["rimSystem"], { tradeWithRimNomad: () => this.ask("bargain") });
    this.replace(sim["wandererSystem"], {
      tradeWithNpc: (action: string) => {
        // An upgrade brings its own card; topping up leaves the panel open for more.
        if (action === "upgrade") sim.npcTrade = null;
        return this.ask("trade", action);
      },
    });
  }
}
