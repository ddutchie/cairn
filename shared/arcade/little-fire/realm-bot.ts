/**
 * Plays a realm built of rooms as a fair player would: it fights what is awake,
 * steps out of marked ground, pays for what opens the way, and uses each
 * realm's rule on the foes that need it. Tests, `arcade:realms` and the video
 * recorder drive it one tick at a time, before `sim.step()`.
 */
import { backOff, nearestFoe } from "./bot-pace";
import { caveAttackHits } from "./cave-boss";
import { CAVE_TILE } from "./cave";
import { trapHoldsWay } from "./cave-traps";
import type { HuskBrain } from "./foes";
import type { Enemy, LittleFireSim } from "./sim";
import type { StageMark } from "./stage-plan";
import type { RoomRealm } from "./systems/realm-rooms";
import { type Bifrost, OPEN_TICKS, SHARD_DEEP, SHARD_HALF } from "./systems/realms/bifrost";
import { GARMR_PRICE, type Helheim } from "./systems/realms/helheim";
import { HAND_HALF, type Jotunheim, SLAM_REACH } from "./systems/realms/jotunheim";
import { type Muspelheim, VENT_MIN } from "./systems/realms/muspelheim";
import { ICICLE_REACH, type Niflheim } from "./systems/realms/niflheim";
import { CHANNEL_REACH, HAMMER_REACH, HAMMER_WARN, type Svartalfheim } from "./systems/realms/svartalfheim";

/** Which way the bot goes where a realm offers two: -1 left, 1 right. */
export type Side = -1 | 1;
type Spot = { x: number; y: number };
const far = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.y - b.y);

/** What the bot knows of one realm's rule. */
interface Wits {
  /** Where to go before fighting, if anywhere. */
  errand?: Spot | null;
  /** Where to stand so that `foe` walks into trouble. */
  lure?: (foe: Enemy) => Spot | null;
  /** Ground about to hurt. */
  danger?: (at: Spot) => boolean;
  /** Ground not to step onto now. */
  shun?: (at: Spot) => boolean;
  /** Out of reach: not worth going back for. */
  beyond?: (at: Spot) => boolean;
  /** Foes left for good, across a river. */
  behind?: (at: Spot) => boolean;
  /** A foe to leave alone. */
  spare?: Enemy | null;
  /** Whether to press the button on offer. */
  press?: () => boolean;
}

function svartalfheim(sim: LittleFireSim, realm: Svartalfheim, side: Side): Wits {
  const h = sim.hero, room = Math.max(0, realm.reached), ember = sim.realm!.ember;
  const inRoom = (char: string) => realm.at(char).filter(at => realm.roomAt(at.y) === room);
  const beyond = (hot: Spot, foe: Spot, by: number): Spot => {
    const d = far(hot, foe) || 1;
    return { x: hot.x + ((hot.x - foe.x) / d) * by, y: hot.y + ((hot.y - foe.y) / d) * by };
  };
  const forge = (["F", "B", side < 0 ? "M" : "N"] as const).flatMap(char => realm.forgeIn(room) ? [] : inRoom(char))[0];
  const bridge = realm.gateOf(2, "="), winch = room === 2 && !bridge?.open ? inRoom("W")[0] : undefined;
  const vault = room === 2 && !realm.vaultOpen && ember > 16 ? realm.gateOf(2, "+") : undefined;
  const boss = realm.boss && realm.boss.hp > 0 ? realm.boss : null;
  const running = realm.at("U").filter((_, i) => realm.channels[i] > 90);
  const channel = boss && !realm.bossSoft && !running.length && ember > 6
    ? [...realm.at("U")].sort((a, b) => far(a, h) - far(b, h))[0] : null;
  const errand = forge ?? winch ?? channel ?? (sim.enemies.some(e => e.hp > 0) ? null : vault);
  return {
    errand: errand && { x: errand.x, y: errand.y - (forge || winch ? 17 : 0) },
    lure(foe) {
      if (foe === boss) return realm.bossSoft || !running[0] ? null : beyond(running[0], foe, CHANNEL_REACH + 14);
      if (foe.kind !== "husk" || (foe.brain as HuskBrain).soft > 30 || !realm.powered(room)) return null;
      const grates = inRoom("H");
      return grates.length ? beyond(grates[grates.length >> 1], foe, 34) : null;
    },
    danger: at => realm.at("T").some((t, i) => far(t, at) < HAMMER_REACH + 4 && realm.hammerIn(i, t) < HAMMER_WARN)
      || realm.at("U").some((u, i) => realm.channels[i] > 0 && far(u, at) < CHANNEL_REACH - 4),
    press: () => {
      const label = realm.prompt!.label;
      if (label.startsWith("OPEN THE VAULT")) return ember > 14;
      if (label.startsWith("GATE")) return side < 0;
      if (label.startsWith("RUNE")) return side > 0;
      return !label.startsWith("FILL") || !!channel;
    },
  };
}

function muspelheim(sim: LittleFireSim, realm: Muspelheim, side: Side): Wits {
  const h = sim.hero, heat = sim.realm!.ember, room = Math.max(0, realm.reached), su = realm.surtr;
  const foes = sim.enemies.filter(e => e.hp > 0), close = foes.filter(e => far(e, h) < 70).length;
  const vents = realm.at("V").filter(at => realm.roomAt(at.y) === room);
  const cold = room === 4 && su.phase !== "done" && heat < VENT_MIN + 0.5;
  const dry = realm.tideAt(h.x, h.y);
  let errand: Spot | null = null;
  if (room === 4 && su.phase === "stuck" && !cold) errand = { x: su.cuts[0].x + (h.x < su.cuts[0].x ? -24 : 24), y: h.y };
  else if (cold) errand = [...vents].sort((a, b) => far(a, h) - far(b, h))[0];
  else if (room === 2 && side > 0 && !foes.length && sim.gearClaimDay !== sim.day) {
    // Out over the crust to the shrine, only on a full tide's dry ground.
    const [chest] = realm.at("C"), w = realm.at("w")[0];
    if (realm.tideIn("w", w) > 260 || dry !== Infinity || far(chest, h) < 60) errand = chest;
  } else if (room === 3 && !close) {
    const rows = realm.at("S").map(at => at.y), next = rows.filter(y => y > h.y - 8).sort((a, b) => a - b)[0];
    if (next !== undefined && next - h.y < 70) {
      // One half of the slabs, and wait for it: it is never long.
      const x = h.x < 0 ? -24 : 24;
      errand = { x, y: dry !== Infinity || realm.tideIn("S", { x, y: next, z: 0 }) > 110 ? next + 76 : Math.min(h.y, next - 22) };
    }
  }
  return {
    errand,
    danger: at => realm.tideAt(at.x, at.y) < 50 || realm.fuses.some(fuse => far(fuse, at) < 42)
      || (su.phase === "wind" && su.cuts.some(cut => Math.abs(at.x - cut.x) < cut.hx + 7 && Math.abs(at.y - cut.y) < cut.hy + 7)),
    shun: at => dry === Infinity && realm.tideAt(at.x, at.y) < 110,
    press: () => (room === 4 && su.phase !== "done" ? (su.phase === "stuck" && realm.byBlade) || heat > 26 : heat > 24 || (close > 1 && heat > 15)),
  };
}

/** Out of a dead end: the first step of the shortest walk to anywhere north of `y`. */
function wayRound(sim: LittleFireSim, y: number): Spot | null {
  const at = (v: number) => Math.floor(v / CAVE_TILE) * CAVE_TILE + CAVE_TILE / 2, h = sim.hero;
  const start = { x: at(h.x), y: at(h.y) }, from = new Map<string, Spot>([[`${start.x},${start.y}`, start]]);
  const queue: Spot[] = [start];
  for (const spot of queue) {
    if (spot.y >= y) {
      let step = spot;
      for (let back = from.get(`${step.x},${step.y}`)!; back !== start && back !== step; back = from.get(`${step.x},${step.y}`)!) step = back;
      return step;
    }
    if (queue.length > 600) return null;
    for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
      const next = { x: spot.x + dx * CAVE_TILE, y: spot.y + dy * CAVE_TILE }, key = `${next.x},${next.y}`;
      if (from.has(key) || !sim.canWalkTo(next.x, next.y, false)) continue;
      from.set(key, spot);
      queue.push(next);
    }
  }
  return null;
}

function jotunheim(sim: LittleFireSim, realm: Jotunheim, side: Side): Wits {
  const h = sim.hero, room = Math.max(0, realm.reached), c = realm.chase;
  const giant = realm.sleepers.find(g => g.room === room && !g.slams && Math.abs(g.y - h.y) < 150);
  const foes = sim.enemies.filter(e => e.hp > 0);
  // Dark beside a sleeper, on the causeway, and to creep up on a warg. Light to be fair to everything else.
  const dark = !!giant || room === 4 || foes.some(e => e.lost && far(e, h) < 160);
  let errand: Spot | null = null;
  if (room === 4 && c.phase !== "done") {
    const { y0, y1 } = realm.causeway, ahead = Math.min(y1 - 20, h.y + 40);
    // Far enough ahead that a pocket between two breaks isn't taken for the way on.
    errand = (h.y > y0 + 10 && wayRound(sim, Math.min(y1 - 20, h.y + 110))) || { x: Math.max(-36, Math.min(36, h.x)), y: Math.max(y0 + 40, ahead) };
  } else if (room === 2 && side > 0 && !foes.length && sim.gearClaimDay !== sim.day) errand = realm.at("C")[0];
  return {
    errand,
    danger: at => realm.sleepers.some(g => g.slams && g.t < 74 && far(g.at, at) < SLAM_REACH + 6)
      || (!!c.hand && Math.abs(at.x - c.hand.x) < HAND_HALF.x + 7 && Math.abs(at.y - c.hand.y) < HAND_HALF.y + 7),
    press: () => dark !== realm.shut,
  };
}

function niflheim(sim: LittleFireSim, realm: Niflheim, side: Side): Wits {
  const h = sim.hero, room = Math.max(0, realm.reached), ember = sim.realm!.ember, b = realm.brood;
  const foes = sim.enemies.filter(e => e.hp > 0), close = foes.some(e => far(e, h) < 70 && !e.lost);
  let errand: Spot | null = null;
  if (room === 5 && (b.phase === "under" || b.phase === "rise")) {
    // On sound ice within its reach, never still for long.
    const a = realm.time * 0.012, { x, y } = realm.pool;
    const south = x === 0 ? 1 : 0, turn = Math.sin(a) * 0.7 + (south ? Math.PI / 2 : x < 0 ? 0 : Math.PI);
    errand = { x: x + Math.cos(turn) * 52, y: y + Math.sin(turn) * 38 };
  } else if (!close) {
    const spring = realm.springs.find(at => at.heat > 0 && realm.roomAt(at.y) === room && far(at, h) < 200);
    if (spring && (!spring.used || (ember < 14 && spring.heat > 60))) errand = spring;
    else if (room === 2 && side > 0 && !foes.length && sim.gearClaimDay !== sim.day) errand = realm.at("C")[0];
  }
  return {
    errand,
    // Frozen men take warmth, not blows.
    lure: foe => ((realm.thawed(foe) ?? 1) < 1 && far(foe, h) > realm.thawReach - 8 ? foe : null),
    danger: at => realm.inStrike(at.x, at.y, 5) || realm.icicles.some(it => !!it.t && far(it, at) < ICICLE_REACH + 5)
      || (realm.iceAt(at.x, at.y)?.crack ?? 0) > 0.6,
  };
}

function helheim(sim: LittleFireSim, realm: Helheim, side: Side): Wits {
  const h = sim.hero, room = Math.max(0, realm.reached), ember = sim.realm!.ember, f = realm.ferry;
  const foes = sim.enemies.filter(e => e.hp > 0), dead = foes.filter(e => realm.isDead(e) && far(e, h) < 80).length;
  let errand: Spot | null = null;
  if (room === 2 && h.y < f.north + 34) {
    const near = foes.some(e => !realm.isDead(e) || (far(e, h) < 60 && e.y < f.south));
    if (realm.aboard) errand = f.y === f.north ? { x: f.x, y: f.north + 50 } : f.carried ? { x: f.x, y: f.south - 34 } : { x: f.x, y: f.y };
    else if (h.y > f.north) errand = { x: f.x, y: f.north + 50 };
    else if (!near) errand = f.y === f.south ? { x: f.x, y: f.south } : f.to === f.south ? { x: f.x, y: f.south - 30 } : realm.at("B").filter(at => at.y < f.south)[0];
  } else if (room === 1 && side < 0 && realm.bearer && !realm.pack && !foes.some(e => e !== realm.bearer && far(e, h) < 90)) errand = realm.bearer;
  return {
    errand,
    beyond: at => h.y > f.north && at.y < f.north,
    behind: at => h.y > f.north + 20 && at.y < f.south,
    // They stand still in the light: never on top of one.
    lure: foe => (foe.lost && far(foe, h) < 14 ? { x: foe.x, y: foe.y - 34 } : null),
    spare: side > 0 || room !== 1 ? realm.bearer : null,
    press: () => {
      const label = realm.prompt!.label;
      if (label.startsWith("RING")) return h.y < f.south && f.to !== f.south;
      if (label.startsWith("GIVE")) return side > 0 && ember > GARMR_PRICE + 9;
      return dead > 1 && realm.gutterIn < 6 && ember > 10;
    },
  };
}

function bifrost(sim: LittleFireSim, realm: Bifrost, side: Side): Wits {
  const h = sim.hero, room = Math.max(0, realm.reached), ember = sim.realm!.ember;
  const foes = sim.enemies.filter(e => e.hp > 0), close = foes.some(e => far(e, h) < 70);
  const span = realm.shards, south = span[0].y - SHARD_DEEP, north = span[2].y + SHARD_DEEP;
  const boss = realm.boss && realm.boss.hp > 0 ? realm.boss : null;
  let errand: Spot | null = null;
  if (h.y > south - 26 && h.y < north && !(h.y < south && close)) {
    // Onto the next shard while it overlaps the one underfoot, and ride until then.
    const on = realm.shardUnder(h.x, h.y), next = span.find(at => at.y > h.y + (on ? SHARD_DEEP : 0));
    const step = on && next ? (on.x + next.x) / 2 : on?.x ?? span[0].x;
    const wide = !on || !next || Math.abs(on.x - next.x) < SHARD_HALF * 1.3;
    errand = { x: step, y: wide && Math.abs(step - h.x) < 9 ? h.y + 24 : h.y };
  } else if (boss) {
    const cold = realm.at("U").filter((_, i) => !realm.pyres[i]).sort((a, b) => far(a, h) - far(b, h));
    if (!realm.open && ember > 4 && cold.length) errand = { x: cold[0].x, y: cold[0].y - 14 };
  } else {
    const post = realm.posts.find((at, i) => !realm.lit[i] && realm.roomAt(at.y) === room);
    const fork = realm.rooms[2], gate = realm.gateOf(2)!;
    if (!close && post && ember > 7 && (room !== 2 || side > 0) && far(post, h) < 260 && post.y > h.y - 60) errand = { x: post.x, y: post.y - 14 };
    else if (room === 2 && !close && h.y > fork.y0 + 30 && h.y < fork.y0 + 100) errand = { x: gate.x + (side < 0 ? -96 : 84), y: fork.y0 + 116 };
  }
  return {
    errand,
    // Across the broken span, or on the fork's other arm.
    beyond: at => (h.y > north && at.y < north) || (room === 2 && Math.sign(at.x - realm.gateOf(2)!.x) !== Math.sign(h.x - realm.gateOf(2)!.x)),
    // Fight the Great Snuffer in the middle: its rim goes.
    danger: at => !!boss && realm.rimIn < 60 && far(at, realm.at("X")[0]) > 128,
    press: () => (realm.prompt!.label.startsWith("RELIGHT") ? ember > 3 && realm.open < OPEN_TICKS : ember > 7),
  };
}

function witsOf(sim: LittleFireSim, rooms: RoomRealm, side: Side): Wits {
  // By kind, not class: a capture script drives the page's realm from its own bundle.
  switch (sim.realm!.kind) {
    case "bifrost": return bifrost(sim, rooms as Bifrost, side);
    case "svartalfheim": return svartalfheim(sim, rooms as Svartalfheim, side);
    case "muspelheim": return muspelheim(sim, rooms as Muspelheim, side);
    case "helheim": return helheim(sim, rooms as Helheim, side);
    case "niflheim": return niflheim(sim, rooms as Niflheim, side);
    case "jotunheim": return jotunheim(sim, rooms as Jotunheim, side);
    default: return {};
  }
}

export class RoomBot {
  private stalled = 0;
  private foe: Enemy | null = null;
  private health = 0;
  constructor(private readonly side: Side = -1) {}

  step(sim: LittleFireSim): void {
    const rooms = sim.realm?.rooms;
    if (!rooms) return;
    if (sim.caveGearOpen) { sim.chooseCaveReward(0); return; }
    const h = sim.hero, wits = witsOf(sim, rooms, this.side);
    const prompt = rooms.prompt;
    // Whether to go home is for whoever plays on this device.
    if (rooms.met) { if (prompt && sim.isLocal && !sim.trips.ask) sim.realmSystem.interact(); return; }
    if (prompt?.can && !prompt.label.startsWith("GO HOME") && (wits.press?.() ?? true)) sim.realmSystem.interact();

    const awake = sim.enemies.filter(e => e.hp > 0 && e !== wits.spare && !wits.behind?.(e)).sort((a, b) => far(a, h) - far(b, h));
    const foe = this.foe = nearestFoe(awake, h, this.foe);
    // Marked ground first: out of it by the shortest open way, with a dash for the big blows.
    const struck = (at: Spot) => !!wits.danger?.(at)
      || awake.some(e => e.caveAttack && e.caveAttack.remaining < 40 && caveAttackHits(e.caveAttack, at.x, at.y));
    if (struck(h)) {
      for (const r of [22, 40, 62, 86]) {
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2, at = { x: h.x + Math.cos(a) * r, y: h.y + Math.sin(a) * r };
          if (struck(at) || !sim.canWalkTo(at.x, at.y, false, h.z)) continue;
          sim.moveTarget = at;
          return;
        }
      }
    }
    const range = sim.heroAttackRange;
    const near = foe && far(foe, h) < Math.max(70, range);
    const prize = rooms.cinders.find(c => !wits.beyond?.(c));
    let goal: Spot | null;
    if (wits.errand && !(near && foe !== rooms.boss && foe.kind !== "husk")) goal = wits.errand;
    else if (foe) {
      this.stalled = foe.hp === this.health ? this.stalled + 1 : 0;
      this.health = foe.hp;
      const lure = wits.lure?.(foe);
      const sees = sim["stageSystem"].lineIsClear(h.x, h.y, foe.x, foe.y);
      if (lure && this.stalled < 500) goal = lure;
      // Getting nowhere: go closer for a while, then back off again, as shots fly past a foe underfoot.
      else if (this.stalled % 240 > 120 || !sees || far(foe, h) > range * 0.8) goal = foe;
      else if (sim.heroClass !== "melee" && far(foe, h) < 38) goal = backOff(sim, foe, (x, y) => sim.canWalkTo(x, y, false, h.z) && !struck({ x, y }));
      else goal = null;
    } else goal = prize ?? this.onward(rooms);
    if (goal && rooms.stage.traps) {
      // Wait for a blade to swing past.
      const d = far(goal, h) || 1, stride = Math.min(1, 14 / d);
      if (trapHoldsWay(rooms.stage.traps.filter(trap => trap.kind === "blade"), sim.animT, h.x, h.y, h.x + (goal.x - h.x) * stride, h.y + (goal.y - h.y) * stride)) goal = null;
    }
    if (goal && wits.shun) {
      const d = far(goal, h) || 1, at = { x: h.x + ((goal.x - h.x) / d) * 12, y: h.y + ((goal.y - h.y) / d) * 12 };
      if (d > 12 && wits.shun(at)) goal = null;
    }
    sim.moveTarget = goal && { x: goal.x, y: goal.y };
  }

  /** The way on: through the gate of the first room not behind the hero, then to the keeper. */
  private onward(rooms: RoomRealm): StageMark | null {
    const next = rooms.rooms[rooms.reached + 1];
    if (!next) return rooms.at("K")[0] ?? null;
    const gate = rooms.gateOf(rooms.reached);
    return gate ? { x: gate.x, y: next.y0 + 30, z: 0 } : null;
  }
}
