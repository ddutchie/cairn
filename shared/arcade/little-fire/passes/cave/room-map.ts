/** The little map of a cavern's rooms under its name: see `room-map.ts` for what it may show. */
import { INK } from "../../../pixel/painter";
import { roomMap } from "../../room-map";
import type { FrameCtx } from "../frame";

/** Between one room and the next, and from the frame to the outermost rooms. */
const ACROSS = 17, UP = 13, EDGE = 9;
const WON = "#8dff9a", HERE = "#a8eaff", WALKED = "#5fae78", UNKNOWN = "#8b98bc", SHUT = "#ff5a6e", GOLD = "#ffd36b";

export function drawRoomMap(f: Pick<FrameCtx, "sim" | "rect" | "strokeRect" | "textC">, left: number, top: number): void {
  const s = f.sim, { rooms, ways } = roomMap(s);
  const west = Math.min(...rooms.map(r => r.east)), north = Math.max(...rooms.map(r => r.north));
  const w = (Math.max(...rooms.map(r => r.east)) - west) * ACROSS + EDGE * 2 + 1, h = (north - Math.min(...rooms.map(r => r.north))) * UP + EDGE * 2 + 1;
  f.rect(left, top, w, h, INK, 0.72);
  f.strokeRect(left, top, w, h, "#2a3550");
  const spots = new Map(rooms.map(r => [r.index, { x: left + EDGE + (r.east - west) * ACROSS, y: top + EDGE + (north - r.north) * UP }]));

  for (const way of ways) {
    const a = spots.get(way.from)!, b = spots.get(way.to)!, dx = b.x - a.x, dy = b.y - a.y, steps = Math.max(Math.abs(dx), Math.abs(dy));
    const at = (i: number) => [Math.round(a.x + dx * i / steps), Math.round(a.y + dy * i / steps)] as const;
    if (way.been && !(dx && dy)) f.rect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(dx) + 1, Math.abs(dy) + 1, WALKED);
    // Dotted until it has been walked.
    else for (let i = 0; i <= steps; i += way.been ? 1 : 2) f.rect(...at(i), 1, 1, way.been ? WALKED : "#4a5672");
  }
  for (const { from, to, shut, drop } of ways) {
    const a = spots.get(from)!, b = spots.get(to)!, x = Math.round((a.x + b.x) / 2), y = Math.round((a.y + b.y) / 2);
    if (shut === "key") {
      f.rect(x - 2, y - 1, 5, 4, SHUT);
      f.strokeRect(x - 1, y - 3, 3, 3, SHUT);
    } else if (shut === "bar") {
      if (Math.abs(b.x - a.x) >= Math.abs(b.y - a.y)) f.rect(x, y - 2, 2, 5, SHUT); else f.rect(x - 2, y, 5, 2, SHUT);
    } else if (drop) {
      // An arrowhead the way it goes.
      const ux = Math.sign(b.x - a.x), uy = Math.abs(b.y - a.y) > Math.abs(b.x - a.x) ? Math.sign(b.y - a.y) : 0;
      if (uy) { f.rect(x - 2, y, 5, 1, HERE); f.rect(x - 1, y + uy, 3, 1, HERE); f.rect(x, y + uy * 2, 1, 1, HERE); }
      else { f.rect(x, y - 2, 1, 5, HERE); f.rect(x + ux, y - 1, 1, 3, HERE); f.rect(x + ux * 2, y, 1, 1, HERE); }
    }
  }
  for (const room of rooms) {
    const { x, y } = spots.get(room.index)!, color = room.won ? WON : HERE;
    if (room.here) {
      f.rect(x - 4, y - 4, 9, 9, s.calm || (s.t >> 4) & 1 ? "#ffffff" : HERE);
      f.rect(x - 3, y - 3, 7, 7, INK);
    }
    if (room.chest) {
      f.rect(x - 3, y - 2, 7, 5, "#c98a2c");
      f.rect(x - 3, y - 2, 7, 2, GOLD);
      f.rect(x, y - 1, 1, 2, INK);
    } else if (room.been) f.rect(x - 2, y - 2, 5, 5, color);
    else {
      f.rect(x - 3, y - 3, 7, 7, INK);
      f.textC("?", x + 1, y - 2, UNKNOWN);
    }
    if (room.key) {
      f.strokeRect(x + 2, y - 7, 3, 3, GOLD);
      f.rect(x + 5, y - 6, 3, 1, GOLD);
      f.rect(x + 7, y - 5, 1, 1, GOLD);
    }
  }
}
