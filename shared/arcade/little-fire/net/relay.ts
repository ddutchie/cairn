/**
 * How browsers find each other: rooms of up to three, met by a code or from the
 * open queue. This decides who may be where and passes text between them; the
 * sockets are the server's (`prototypes/little-fire-relay/`), and a browser's side
 * is `scripts/arcade-play/web-link.ts`. It knows nothing of the game.
 */
import { readGame, readPlayedOn, type GameRecord, type GameTold, type PlayedOn } from "./relay-log";

/** A browser to the relay. */
export type RelayWish =
  /** Into the longest-waiting open room, or a new one. */
  | { do: "find"; version: number }
  /** A new room that only its code opens. */
  | { do: "invite"; version: number }
  | { do: "join"; version: number; code: string }
  /** The run has begun: let nobody else in. */
  | { do: "close"; on?: PlayedOn }
  /** From the host, now and then: how the run is going. */
  | { do: "tell"; game: GameTold }
  /** What two browsers need to connect directly. Only in rooms where they may. */
  | { do: "signal"; to: string; data: unknown }
  | { do: "send"; to: string; text: string };

/** The relay to a browser. */
export type RelayNews =
  /** In a room, as `me`, with `here` already in it. `direct`: these may connect to each other, and so see each other's address. */
  | { is: "room"; me: string; code: string; here: string[]; direct: boolean }
  | { is: "here" | "gone"; id: string }
  | { is: "signal"; from: string; data: unknown }
  | { is: "got"; from: string; text: string }
  | { is: "refused"; why: string };

/** One line of the website's list of open games. */
export interface OpenGame { code: string; players: number; of: number; waited: number }

export const ROOM_SIZE = 3;
/** No letters or digits that read alike. */
const LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789", CODE_LENGTH = 5;
/** How long a room may wait to begin, and may last at all, in ms. */
export const ROOM_WAITS = 30 * 60_000, ROOM_LASTS = 8 * 3_600_000;

export const isRoomCode = (code: unknown): code is string =>
  typeof code === "string" && code.length === CODE_LENGTH && [...code].every(letter => LETTERS.includes(letter));

interface Room { code: string; version: number; open: boolean; begun: boolean; since: number; here: string[];
  /** When it began, who tells of it, and the last they said. */
  beganAt: number; teller?: string; game?: GameTold; written: boolean;
  /** What each plays on, and whose the heroes are. Only the first is written down, by hero. */
  on: Map<string, PlayedOn>; seats: string[];
}

export class RelayRooms {
  private readonly rooms = new Map<string, Room>();
  private readonly roomOf = new Map<string, Room>();

  /** `roll(n)`: a whole number under n nobody can guess. `most`: rooms at once. */
  constructor(private readonly tell: (id: string, news: RelayNews) => void, private readonly now: () => number,
    private readonly roll: (n: number) => number, private readonly most = 100,
    private readonly write: (record: GameRecord) => void = () => {}) {}

  get size(): number { return this.rooms.size; }
  /** Players in a run, and waiting for one, just now. */
  get present(): { playing: number; waiting: number } {
    let playing = 0, waiting = 0;
    for (const { begun, here } of this.rooms.values()) if (begun) playing += here.length; else waiting += here.length;
    return { playing, waiting };
  }

  /** Do what a browser asks. False when it made no sense, or named a room that is not there. */
  hear(id: string, wish: RelayWish): boolean {
    const room = this.roomOf.get(id);
    switch (wish?.do) {
      case "find": case "invite": case "join": {
        if (room || !Number.isSafeInteger(wish.version)) return false;
        if (wish.do !== "join") return this.enter(id, (wish.do === "find" && this.waiting(wish.version)) || this.make(wish.version, wish.do === "find"));
        const found = isRoomCode(wish.code) ? this.rooms.get(wish.code) : undefined;
        if (found && !found.begun && found.here.length < ROOM_SIZE && found.version === wish.version) return this.enter(id, found);
        this.tell(id, { is: "refused", why: !found ? "THAT GAME IS NO LONGER THERE" : found.begun ? "THAT GAME HAS ALREADY BEGUN"
          : found.version !== wish.version ? "RELOAD THE PAGE TO JOIN THIS GAME" : "THAT GAME IS FULL" });
        return !!found;
      }
      case "close": {
        if (!room) return false;
        if (!room.begun) { room.begun = true; room.beganAt = this.now(); }
        const on = readPlayedOn(wish.on);
        if (on) room.on.set(id, on);
        return true;
      }
      case "tell": {
        const game = readGame(wish.game);
        if (!room?.begun || !game || (room.teller ??= id) !== id) return false;
        // The same group tries again: another run, and another line.
        if (room.game?.fell && !game.fell) {
          room.written = false;
          room.beganAt = this.now();
          // A bot has the hero of whoever is gone.
          for (const other of room.on.keys()) if (!room.here.includes(other)) room.on.delete(other);
        }
        room.game = game;
        const { seats } = wish.game;
        if (Array.isArray(seats) && seats.length === game.heroes.length) room.seats = seats;
        if (game.fell) this.close(room);
        return true;
      }
      case "signal":
        if (!room || room.open || !this.together(room, id, wish.to)) return false;
        this.tell(wish.to, { is: "signal", from: id, data: wish.data });
        return true;
      case "send":
        if (!room || typeof wish.text !== "string" || !this.together(room, id, wish.to)) return false;
        this.tell(wish.to, { is: "got", from: id, text: wish.text });
        return true;
      default: return false;
    }
  }

  leave(id: string): void {
    const room = this.roomOf.get(id);
    if (!room) return;
    this.roomOf.delete(id);
    room.here = room.here.filter(other => other !== id);
    for (const other of room.here) this.tell(other, { is: "gone", id });
    if (room.teller === id || !room.here.length) this.close(room);
    if (!room.here.length) this.rooms.delete(room.code);
  }

  /** Write down every run still going: the relay is about to stop. */
  stop(): void { for (const room of this.rooms.values()) if (room.begun) this.close(room); }

  private close(room: Room): void {
    if (room.written) return;
    room.written = true;
    const { game: told, open, begun } = room, at = this.now();
    // Begun without a word from its host: there is nothing to tell.
    if (begun && !told) return;
    const { fell, ...game } = told ?? {}, on = told?.heroes.map((_, i) => room.on.get(room.seats[i]) ?? null);
    this.write({ at, how: open ? "open" : "link", seconds: Math.round((at - (begun ? room.beganAt : room.since)) / 1000), end: begun ? fell ?? "left" : "nobody", ...told && { game: game as GameRecord["game"], ...on?.some(Boolean) && { on } } });
  }

  /** Everyone in rooms that waited or lasted too long, for the server to let go. */
  get overdue(): string[] {
    return [...this.rooms.values()].filter(room => this.now() - room.since > (room.begun ? ROOM_LASTS : ROOM_WAITS)).flatMap(room => room.here);
  }

  /** Open games with room for one more, the longest waiting first. */
  list(version?: number): OpenGame[] {
    return this.joinable(version).map(({ code, here, since }) => ({ code, players: here.length, of: ROOM_SIZE, waited: Math.round((this.now() - since) / 1000) }));
  }

  private together(room: Room, id: string, to: unknown): boolean { return to !== id && room.here.includes(to as string); }

  private joinable(version?: number): Room[] {
    return [...this.rooms.values()].filter(room => room.open && !room.begun && room.here.length < ROOM_SIZE && (version === undefined || room.version === version));
  }
  private waiting(version: number): Room | undefined { return this.joinable(version)[0]; }

  private make(version: number, open: boolean): Room | null {
    if (this.rooms.size >= this.most) return null;
    let code: string;
    do code = Array.from({ length: CODE_LENGTH }, () => LETTERS[this.roll(LETTERS.length)]).join(""); while (this.rooms.has(code));
    const room: Room = { code, version, open, begun: false, since: this.now(), here: [], beganAt: 0, written: false, on: new Map(), seats: [] };
    this.rooms.set(code, room);
    return room;
  }

  private enter(id: string, room: Room | null): boolean {
    if (!room) { this.tell(id, { is: "refused", why: "TOO MANY GAMES JUST NOW · TRY LATER" }); return true; }
    this.tell(id, { is: "room", me: id, code: room.code, here: [...room.here], direct: !room.open });
    for (const other of room.here) this.tell(other, { is: "here", id });
    room.here.push(id);
    this.roomOf.set(id, room);
    return true;
  }
}
