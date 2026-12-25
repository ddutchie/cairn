/**
 * Ratatoskr out in the realms. He waits by a room's way out, says a word about
 * what comes next once the room is won, and runs on ahead. He is only company:
 * nothing in the realm sees him, and he changes nothing.
 */
import { caveTileKey } from "../cave";
import type { RoomRealm } from "./realm-rooms";

/** How far to the side and ahead the hero may be when he speaks, so he is on screen, and how long he stays to be read. */
const HEAR_X = 62, HEAR_Y = 70, STAY = 210;
/** The hero is on top of him: he goes early. */
const SHY = 16;
const RUN = 2.4, RUN_ON = 70;

export class Messenger {
  x = 0; y = 0; z = 0;
  yaw = 0;
  /** Waits, talks, runs through the gate, and is gone until the next room. */
  mood: "wait" | "talk" | "run" | "gone" = "gone";
  t = 0;
  private room = -1;

  /** What he is saying, a line each. */
  lines(realm: RoomRealm): readonly string[] {
    return this.mood === "talk" || this.mood === "run" ? realm.rooms[this.room].plan.gossip ?? [] : [];
  }

  /** The clear tile nearest to one side of a room's gate. */
  private perch(realm: RoomRealm, room: number): { x: number; y: number; z: number } | null {
    const gate = realm.gateOf(room);
    if (!gate) return null;
    const { world, pits } = realm.stage, wantX = gate.x + (room % 2 ? -1 : 1) * (gate.half + 14), wantY = gate.y - 22;
    const taken = [...realm.marks].flatMap(([char, marks]) => char === "#" ? [] : marks);
    let best: { x: number; y: number; z: number } | null = null, least = 90;
    for (const cell of world.floor.values()) {
      const x = cell.x + 6, y = cell.y + 6, d = Math.hypot(x - wantX, y - wantY);
      if (d >= least || y > gate.y - 10 || Math.abs(x - gate.x) < gate.half + 4) continue;
      const key = caveTileKey(x, y);
      if (pits?.has(key) || realm.closed.has(key) || taken.some(at => Math.hypot(at.x - x, at.y - y) < 11)) continue;
      best = { x, y, z: cell.z };
      least = d;
    }
    return best;
  }

  step(realm: RoomRealm, hero: { x: number; y: number }): void {
    this.t++;
    const room = realm.reached;
    // The hero went on without waiting: he runs along, still talking.
    if (room !== this.room && (this.mood === "wait" || this.mood === "talk")) this.set("run");
    if (room !== this.room && this.mood !== "run") {
      // He keeps out of a boss's way until it is over.
      const [boss] = realm.at("X");
      if (boss && realm.roomAt(boss.y) === room && !realm.won[room]) { this.mood = "gone"; return; }
      this.room = room;
      const at = realm.rooms[room]?.plan.gossip ? this.perch(realm, room) : null;
      this.mood = at ? "wait" : "gone";
      this.t = 0;
      if (at) Object.assign(this, at);
    }
    if (this.mood === "gone") return;
    const gate = realm.gateOf(this.room)!, dx = hero.x - this.x, dy = hero.y - this.y, d = Math.hypot(dx, dy);
    if (this.mood !== "run") this.yaw = d < 140 ? Math.atan2(dx, -dy) : 0;
    if (this.mood === "wait" && realm.won[this.room] && Math.abs(dx) < HEAR_X && Math.abs(dy) < HEAR_Y) this.set("talk");
    else if (this.mood === "talk" && gate.lift >= 1 && (this.t > STAY || d < SHY)) this.set("run");
    if (this.mood !== "run") return;
    // Along to the gate, then north through it.
    const inGate = this.y > gate.y - 8, tx = inGate ? this.x : gate.x, ty = inGate ? gate.y + RUN_ON + 10 : gate.y;
    const rx = tx - this.x, ry = ty - this.y, far = Math.hypot(rx, ry) || 1;
    this.x += (rx / far) * RUN;
    this.y += (ry / far) * RUN;
    this.yaw = Math.atan2(rx, -ry);
    const ground = realm.stage.world.floor.get(caveTileKey(this.x, this.y));
    if (ground) this.z += (ground.z - this.z) * 0.35;
    if (this.y > gate.y + RUN_ON) this.set("gone");
  }

  private set(mood: Messenger["mood"]): void {
    this.mood = mood;
    this.t = 0;
  }
}
