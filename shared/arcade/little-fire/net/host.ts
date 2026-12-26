/**
 * A group's game on the device that runs it. The sim here is the real one; the
 * host moves the friends' heroes by the input they send, does what they ask as
 * them (so the game's own checks of reach, wood and time decide), and tells
 * everyone what changed.
 */
import { EVERYONES_EVENTS, type LittleFireSim } from "../sim";
import type { Player, PlayerNews } from "../player";
import { SureChannel, type Link } from "./link";
import { Watcher } from "./mirror";
import { ORDERS, type OrderMessage } from "./orders";
import { BOARD, boardOf, NET_EVERY, PLAYER, placeOf, ROOTS, seatPlayers, type Ground, type MovesMessage, type Place, type StateMessage, type Steer, type Tap } from "./state";
import type { HeroClass } from "../models";

/** Steps of input kept in hand; more than this and one is let go each tick, so a burst doesn't leave a hero behind for good. */
const INPUTS_IN_HAND = 5;
/** Ticks a hero keeps walking when no input comes, before standing still. */
const WALK_ON = 24;
/** Ticks an order waits for the hero to get where it was given. */
const ORDER_WAIT = 45;
/** What a guest's own device works out for itself, or nobody else should hear. */
const OWN_EARS: ReadonlySet<string> = new Set(["panel", "select", "heartbeat", "fire-sputter"]);
/** Heard by everyone wherever they stand. */
const everyones = (event: string): boolean =>
  event.startsWith("sting-") || event.startsWith("storm-") || EVERYONES_EVENTS.has(event) || event === "phase" || event === "wave" || event === "tree-rise" || event === "world-fire-light";

const tenth = (n: number): number => Math.round(n * 10) / 10;
const hundredth = (n: number): number => Math.round(n * 100) / 100;

export interface Seat { id: string; heroClass: HeroClass }

interface Guest {
  id: string;
  player: Player;
  channel: SureChannel;
  /** Input not used yet, oldest first, and the last used. */
  inputs: { n: number; steer: Steer }[];
  used: number;
  hungry: number;
  orders: (OrderMessage & { due: number })[];
  /** The tick its input was last stepped by the sim. */
  stepped: number;
  heardAt: number;
}

export class HostGame {
  tick = 0;
  private readonly guests: Guest[];
  private place: Place = "valley";
  private taps: Tap[] = [];
  private watchers = new Map<string, Watcher>();
  private looks = 0;
  /** While over nought, sounds and banners are this device's own. */
  private quiet = 0;
  private readonly seen = new WeakSet<object>();
  private floor = new Map<number, number>();
  private collapses = 0;
  private ended = false;

  /** `seats` starts with this device's own. */
  constructor(private readonly sim: LittleFireSim, private readonly link: Link, seed: number, seats: readonly Seat[], private readonly now: () => number) {
    seatPlayers(sim, seed, seats.map(s => s.heroClass), 0);
    this.guests = seats.slice(1).map((seat, i) => {
      const guest: Guest = {
        id: seat.id, player: sim.players[i + 1], inputs: [], used: 0, hungry: 0, orders: [], stepped: 0, heardAt: now(),
        channel: new SureChannel((frame, sure) => link.send(seat.id, frame, sure), text => {
          guest.orders.push({ ...JSON.parse(text) as OrderMessage, due: this.tick + ORDER_WAIT });
        }),
      };
      guest.player.remote = { tick: () => this.play(guest), tell: news => this.tell(guest.player, news) };
      return guest;
    });
    this.listen();
  }

  /** Milliseconds since a player was last heard from. */
  silence(id: string): number { return this.now() - (this.guests.find(g => g.id === id)?.heardAt ?? 0); }

  /** A friend has gone: from here on `mind` plays their hero. */
  lose(id: string, mind: NonNullable<Player["mind"]>): void {
    const gone = this.guests.findIndex(g => g.id === id);
    if (gone < 0) return;
    const [{ player }] = this.guests.splice(gone, 1);
    player.remote = undefined;
    player.steer.x = player.steer.y = 0;
    player.mind = mind;
    this.sim["banner"](`${player.name} HAS LOST THE WAY`, "#ffab82");
  }

  /** Give the sim back to a single player. */
  end(): void {
    if (this.ended) return;
    this.ended = true;
    for (const { player } of this.guests) player.remote = undefined;
    for (const undo of this.undo) undo();
  }

  // ── A tick ─────────────────────────────────────────────────────────────────

  step(simStep: () => void): void {
    this.listenIn();
    const { sim } = this, heard = sim.events.length, shake = sim.shake, was = sim.state;
    this.tick++;
    simStep();
    // With bots alone there is nobody to tell.
    if (!this.guests.length) { this.taps.length = 0; return; }
    for (const guest of this.guests) if (guest.stepped !== this.tick) this.wait(guest);
    const { x, y } = sim.local.body;
    for (const event of sim.events.slice(heard)) {
      if (everyones(event)) this.taps.push(["event", event]);
      else if (!OWN_EARS.has(event)) this.taps.push(["from", event, sim.local.heroClass, tenth(x), tenth(y)]);
    }
    if (sim.shake > shake + 0.5) this.taps.push(["shake", hundredth(sim.shake), tenth(x), tenth(y)]);
    if (was === "play" && sim.state === "over") this.taps.push(["over", sim.bannerText, sim.bannerColor]);
    this.gatherSights();
    const place = placeOf(sim);
    if (place !== this.place) this.move(place);
    else if (this.tick % NET_EVERY === 0) { this.sendMoves(); this.sendState(); }
    else if (this.tick === 1) this.sendState();
    this.resend();
  }

  /** Keep the guaranteed messages going, for as long as the game itself stands still. */
  resend(): void {
    this.listenIn();
    const now = this.now();
    for (const { channel } of this.guests) channel.step(now);
  }

  private listenIn(): void {
    this.link.receive((from, text) => {
      const guest = this.guests.find(g => g.id === from);
      if (!guest) return;
      guest.heardAt = this.now();
      if (!guest.channel.take(text, guest.heardAt) && text[0] === "I") this.takeInput(guest, text.slice(1));
    });
  }

  private takeInput(guest: Guest, text: string): void {
    const [last, steers] = JSON.parse(text) as [number, Steer[]];
    if (!Number.isSafeInteger(last) || !Array.isArray(steers)) return;
    const newest = guest.inputs.at(-1)?.n ?? guest.used;
    steers.forEach((steer, i) => {
      const n = last - steers.length + 1 + i;
      if (n > newest && n <= newest + 600) guest.inputs.push({ n, steer });
    });
  }

  /** One hero's tick, run as their player: the next input, and whatever they ordered by then. */
  private play(guest: Guest): void {
    guest.stepped = this.tick;
    const { steer } = guest.player, { sim } = this;
    let next = guest.inputs.shift();
    let dash = next?.steer[3];
    if (next && guest.inputs.length > INPUTS_IN_HAND) {
      next = guest.inputs.shift()!;
      dash ??= next.steer[3];
    }
    if (next) {
      const [x, y, drag] = next.steer, size = Math.max(100, Math.hypot(x, y));
      Object.assign(steer, Number.isFinite(size) ? { x: x / size, y: y / size, drag: !!drag } : { x: 0, y: 0 });
      guest.used = next.n;
      guest.hungry = 0;
    } else if (++guest.hungry > WALK_ON) steer.x = steer.y = 0;
    if (dash && Number.isFinite(dash[0] + dash[1])) sim.dashHero(dash[0], dash[1]);
    this.obey(guest);
  }

  /** The world stands still, or this hero does: input goes by, orders are still heard. */
  private wait(guest: Guest): void {
    guest.used = guest.inputs.at(-1)?.n ?? guest.used;
    guest.inputs.length = 0;
    if (guest.orders.length) this.sim.asPlayer(guest.player, () => this.obey(guest));
  }

  private obey(guest: Guest): void {
    while (guest.orders.length && (guest.orders[0].n <= guest.used || guest.orders[0].due <= this.tick)) {
      const { name, args } = guest.orders.shift()!;
      const order = Object.hasOwn(ORDERS, name) ? ORDERS[name as keyof typeof ORDERS] : undefined;
      if (order && Array.isArray(args)) (order as (sim: LittleFireSim, ...args: unknown[]) => void)(this.sim, ...args);
    }
  }

  // ── What happened ──────────────────────────────────────────────────────────

  private readonly undo: (() => void)[] = [];

  /** Put `make(original)` in place of a method of one of the sim's parts until the game ends. */
  private tap(of: object, name: string, make: (original: (...args: unknown[]) => unknown) => (...args: unknown[]) => unknown): void {
    const at = of as Record<string, unknown>;
    at[name] = make((at[name] as (...args: unknown[]) => unknown).bind(of));
    this.undo.push(() => { delete at[name]; });
  }

  private listen(): void {
    const { sim } = this;
    const hushed = (original: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
      this.quiet++;
      try { return original(...args); } finally { this.quiet--; }
    };
    const heard = (note: (...args: unknown[]) => Tap | null) => (original: (...args: unknown[]) => unknown) => (...args: unknown[]) => {
      const tap = this.quiet ? null : note(...args);
      if (tap) this.taps.push(tap);
      return original(...args);
    };
    const round = (args: unknown[]) => args.map(a => typeof a === "number" ? tenth(a) : a);
    const sound = sim["soundSystem"], sparks = sim["particleSystem"];
    // Each device hears its own steps, foes and weather.
    for (const own of ["stepEnemyCall", "stepSoundscape", "stepWarnings", "stepSound", "exert"]) this.tap(sound, own, hushed);
    this.tap(sim, "updateHeroZone", hushed);
    this.tap(sound, "soundAt", heard((event, at, level = 1) => {
      const { x, y } = at as { x: number; y: number };
      return ["sound", event, tenth(x), tenth(y), level];
    }));
    this.tap(sound, "strike", original => (x, y) => {
      this.taps.push(["strike", tenth(x as number), tenth(y as number)]);
      return hushed(original)(x, y);
    });
    this.tap(sim, "hearFriend", original => () => {
      const me = sim["me"], { body, heroClass } = me;
      for (const event of sim.events.slice(sim["turnEvents"])) {
        if (everyones(event)) continue;
        if (me.remote && event !== "panel") this.taps.push(["own", me.id, event]);
        if (!OWN_EARS.has(event)) this.taps.push(["from", event, heroClass, tenth(body.x), tenth(body.y), me.id]);
      }
      if (sim.shake > sim["turnShake"] + 0.5) this.taps.push(["shake", hundredth(sim.shake), tenth(body.x), tenth(body.y)]);
      hushed(original)();
    });
    this.tap(sim, "banner", heard((text, color) => ["banner", text, color]));
    this.tap(sim, "tellStory", heard(text => ["story", text]));
    this.tap(sparks, "spawnBurst", heard((...args) => ["burst", ...round(args)]));
    this.tap(sparks, "spawnDust", heard((...args) => ["dust", ...round(args)]));
    this.tap(sparks, "leap", heard((from, to, color) => {
      const spot = ({ x, y, z }: { x: number; y: number; z: number }) => ({ x: tenth(x), y: tenth(y), z: tenth(z) });
      return ["leap", spot(from as never), spot(to as never), color];
    }));
    // Their own dash and steps are on their screen already.
    this.tap(sim, "dashHero", original => (...args) => {
      const me = sim["me"], from = this.taps.length, done = original(...args);
      if (me.remote) this.taps = this.taps.filter((tap, i) => i < from || tap[0] !== "burst");
      if (done) this.taps.push(["dash", me.id]);
      return done;
    });
  }

  private tell(player: Player, news: PlayerNews): void { this.taps.push(["news", player.id, news]); }

  /** Things that are launched or fall and then look after themselves: sent once, when first seen. */
  private gatherSights(): void {
    const { sim } = this;
    for (const kind of ["pops", "scorches", "shockwaves", "skyBolts", "foeShots", "deaths"] as const) {
      for (const thing of sim[kind] as object[]) {
        if (this.seen.has(thing)) continue;
        this.seen.add(thing);
        this.taps.push([kind, Object.fromEntries(Object.entries(thing).map(([key, v]) => [key, typeof v === "number" ? hundredth(v) : v as unknown]))]);
      }
    }
  }

  // ── Telling the guests ─────────────────────────────────────────────────────

  private everyone(text: string, sure: boolean): void {
    for (const { id, channel } of this.guests) {
      if (sure) channel.send(text);
      else this.link.send(id, text, false);
    }
  }

  /** Everyone has gone somewhere else: say where, and describe it afresh. */
  private move(to: Place): void {
    this.place = to;
    const { trees } = Object.fromEntries(this.watchers) as { trees?: Watcher };
    this.watchers = new Map(trees && [["trees", trees]]);
    this.collapses = 0;
    this.floor = new Map([...this.sim.stage?.world.floor ?? []].map(([key, cell]) => [key, cell.z]));
    this.sendState({ to, at: this.sim.players.map(({ body: { x, y, z, yaw } }) => [tenth(x), tenth(y), tenth(z), hundredth(yaw)]) });
    this.sendMoves();
  }

  private look(name: string, of: object, rule: ConstructorParameters<typeof Watcher>[0]): unknown {
    let watcher = this.watchers.get(name);
    if (!watcher) this.watchers.set(name, watcher = new Watcher(rule));
    return watcher.look(of, this.tick);
  }

  private sendState(place?: StateMessage["place"]): void {
    const { sim } = this, message: StateMessage = { tick: this.tick };
    if (place) message.place = place;
    const ground = this.groundChange();
    if (ground) message.ground = ground;
    this.looks++;
    for (const { name, of, rule, every } of ROOTS) {
      if (every && !place && this.looks % every !== 0 && this.watchers.has(name)) continue;
      const piece = of(sim), change = piece && this.look(name, piece, rule);
      if (change) (message.roots ??= {})[name] = change;
    }
    for (const player of sim.players) {
      const change = this.look(`player ${player.id}`, player, PLAYER);
      if (change) (message.players ??= {})[player.id] = change;
    }
    // A fresh object each time, so it is compared by what it holds.
    const board = this.look("board", boardOf(sim), BOARD);
    if (board) message.board = board;
    if (this.taps.length) { message.taps = this.taps; this.taps = []; }
    if (Object.keys(message).length > 1) this.everyone(JSON.stringify(message), true);
  }

  private groundChange(): Ground | undefined {
    const { stage } = this.sim;
    if (!stage || stage.collapses === this.collapses) return undefined;
    this.collapses = stage.collapses;
    const z: Ground["z"] = [];
    for (const [key, cell] of stage.world.floor) if (cell.z !== this.floor.get(key)) { this.floor.set(key, cell.z); z.push([key, cell.z]); }
    return { collapses: stage.collapses, z, ...stage.bare && { bare: [...stage.bare] } };
  }

  private sendMoves(): void {
    const { sim } = this;
    const flat = (things: readonly { id: number; x: number; y: number; z: number; yaw: number }[]) =>
      things.flatMap(({ id, x, y, z, yaw }) => [id, tenth(x), tenth(y), tenth(z), hundredth(yaw)]);
    const { penguins } = sim;
    const message: MovesMessage = {
      tick: this.tick,
      used: Object.fromEntries(this.guests.map(({ used, player: { id, body } }) => [id, [used, hundredth(body.x), hundredth(body.y), hundredth(body.yaw), body.swingTimer, body.knockdownTimer]])),
      heroes: sim.players.map(({ body: { x, y, z, yaw, walkPhase } }) => [tenth(x), tenth(y), tenth(z), hundredth(yaw), hundredth(walkPhase)]),
      foes: flat(sim.enemies),
      penguins: placeOf(sim) === "valley" ? flat(penguins) : [],
    };
    // Quick messages must fit one packet: a crowd is told in parts.
    const part = 150;
    for (let at = 0; at === 0 || at < message.foes.length; at += part) {
      this.everyone(`F${JSON.stringify({ ...message, foes: message.foes.slice(at, at + part), ...at && { penguins: [] } })}`, false);
    }
  }
}

