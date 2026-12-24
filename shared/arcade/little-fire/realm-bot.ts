/**
 * Plays a realm built of rooms as a fair player would: it fights what is awake,
 * steps out of marked ground, pays for what opens the way, and uses each
 * realm's rule on the foes that need it. Tests, `arcade:realms` and the video
 * recorder drive it one tick at a time, before `sim.step()`.
 */
import { caveAttackHits } from "./cave-boss";
import { trapHoldsWay } from "./cave-traps";
import type { HuskBrain } from "./foes";
import type { Side } from "./realm-trail";
import type { Enemy, LittleFireSim } from "./sim";
import type { StageMark } from "./stage-plan";
import type { RoomRealm } from "./systems/realm-rooms";
import { CHANNEL_REACH, HAMMER_REACH, HAMMER_WARN, type Svartalfheim } from "./systems/realms/svartalfheim";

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

function witsOf(sim: LittleFireSim, rooms: RoomRealm, side: Side): Wits {
  // By kind, not class: a capture script drives the page's realm from its own bundle.
  switch (sim.realm!.kind) {
    case "svartalfheim": return svartalfheim(sim, rooms as Svartalfheim, side);
    default: return {};
  }
}

export class RoomBot {
  private stalled = 0;
  private health = 0;
  constructor(private readonly side: Side = -1) {}

  step(sim: LittleFireSim): void {
    const rooms = sim.realm?.rooms;
    if (!rooms) return;
    if (sim.caveGearOpen) { sim.chooseCaveReward(0); return; }
    const h = sim.hero, wits = witsOf(sim, rooms, this.side);
    const prompt = rooms.prompt;
    if (prompt?.can && !prompt.label.startsWith("GO HOME") && (wits.press?.() ?? true)) sim.realmSystem.interact();

    const awake = sim.enemies.filter(e => e.hp > 0).sort((a, b) => far(a, h) - far(b, h));
    const foe = awake[0];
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
    const prize = rooms.cinders[0];
    let goal: Spot | null;
    if (wits.errand && !(near && foe !== rooms.boss && foe.kind !== "husk")) goal = wits.errand;
    else if (foe) {
      this.stalled = foe.hp === this.health ? this.stalled + 1 : 0;
      this.health = foe.hp;
      const lure = wits.lure?.(foe);
      const sees = sim["stageSystem"].lineIsClear(h.x, h.y, foe.x, foe.y);
      if (lure && this.stalled < 500) goal = lure;
      else if (this.stalled > 120 || !sees || far(foe, h) > range * 0.8) goal = foe;
      else if (sim.heroClass !== "melee" && far(foe, h) < 38) goal = { x: h.x * 2 - foe.x, y: h.y * 2 - foe.y };
      else goal = null;
    } else goal = prize ?? this.onward(rooms);
    if (goal && rooms.stage.traps) {
      // Wait for a blade to swing past.
      const d = far(goal, h) || 1, stride = Math.min(1, 14 / d);
      if (trapHoldsWay(rooms.stage.traps.filter(trap => trap.kind === "blade"), sim.animT, h.x, h.y, h.x + (goal.x - h.x) * stride, h.y + (goal.y - h.y) * stride)) goal = null;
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
