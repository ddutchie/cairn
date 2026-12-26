import { beforeEach, describe, expect, it } from "vitest";
import { isRoomCode, RelayRooms, ROOM_WAITS, type RelayNews } from "./relay";
import { readPlayedOn, readRecord, type GameRecord } from "./relay-log";

let told: Record<string, RelayNews[]>, now: number, rooms: RelayRooms, log: GameRecord[];
const last = (id: string) => told[id]?.at(-1);
const code = (id: string) => (told[id].find(n => n.is === "room") as { code: string }).code;
beforeEach(() => {
  told = {}; now = 0; log = [];
  let n = 0;
  rooms = new RelayRooms((id, news) => (told[id] ??= []).push(news), () => now, max => (n += 7) % max, 3, record => log.push(record));
});

describe("the relay's rooms", () => {
  it("brings those who look into one open room, through the relay only", () => {
    rooms.hear("a", { do: "find", version: 1 });
    expect(rooms.list()).toMatchObject([{ players: 1, of: 3 }]);
    rooms.hear("b", { do: "find", version: 1 });
    expect(last("b")).toMatchObject({ is: "room", me: "b", here: ["a"], direct: false });
    expect(last("a")).toEqual({ is: "here", id: "b" });
    expect(rooms.hear("a", { do: "signal", to: "b", data: {} })).toBe(false);
    rooms.hear("a", { do: "send", to: "b", text: "hi" });
    expect(last("b")).toEqual({ is: "got", from: "a", text: "hi" });
  });

  it("never lists a private room, and opens it by its code", () => {
    rooms.hear("a", { do: "invite", version: 1 });
    expect(isRoomCode(code("a"))).toBe(true);
    expect(rooms.list()).toEqual([]);
    rooms.hear("b", { do: "find", version: 1 });
    expect(code("b")).not.toBe(code("a"));
    rooms.hear("c", { do: "join", version: 1, code: code("a") });
    expect(last("c")).toMatchObject({ is: "room", here: ["a"], direct: true });
    expect(rooms.hear("a", { do: "signal", to: "c", data: 1 })).toBe(true);
  });

  it("refuses a room that is gone, begun, full or of another version, and keeps rooms apart", () => {
    rooms.hear("a", { do: "invite", version: 1 });
    const join = (id: string, version = 1, to = code("a")) => { rooms.hear(id, { do: "join", version, code: to }); return last(id)!; };
    expect(join("x", 1, "ZZZZZ")).toMatchObject({ is: "refused" });
    expect(join("x", 2)).toMatchObject({ is: "refused" });
    expect(join("b").is).toBe("room");
    expect(join("c").is).toBe("room");
    expect(join("x")).toMatchObject({ why: "THAT GAME IS FULL" });
    rooms.leave("c");
    expect(last("a")).toEqual({ is: "gone", id: "c" });
    rooms.hear("b", { do: "close" });
    expect(join("x")).toMatchObject({ why: "THAT GAME HAS ALREADY BEGUN" });
    expect(rooms.hear("x", { do: "send", to: "a", text: "hi" })).toBe(false);
    rooms.hear("y", { do: "find", version: 1 });
    expect(rooms.hear("y", { do: "send", to: "a", text: "hi" })).toBe(false);
  });

  it("forgets empty rooms, points out stale ones and stops at its limit", () => {
    for (const id of ["a", "b", "c", "d"]) rooms.hear(id, { do: "invite", version: 1 });
    expect(last("d")).toMatchObject({ is: "refused" });
    rooms.leave("a");
    expect(rooms.size).toBe(2);
    now = ROOM_WAITS + 1;
    expect(rooms.overdue).toEqual(["b", "c"]);
  });

  it("writes down each run once, by its host's word but its own clock", () => {
    const game = { heroes: ["magic", "melee"], day: 3, slain: 12, score: 900, direct: true };
    const tell = (id: string, more = {}) => rooms.hear(id, { do: "tell", game: { ...game, ...more } } as never);
    for (const id of ["a", "b"]) rooms.hear(id, { do: "find", version: 1 });
    expect(tell("a")).toBe(false);
    now = 5000;
    rooms.hear("a", { do: "close" });
    expect(tell("a", { name: "someone" })).toBe(true);
    expect(tell("b")).toBe(false);
    for (const bad of [{ heroes: ["magic", "magic"] }, { heroes: ["<b>", "melee"] }, { slain: -1 }, { day: 1.5 }, { score: 1e12 }]) expect(tell("a", bad)).toBe(false);
    now = 65_000;
    tell("a", { slain: 20, fell: "fire" });
    rooms.leave("a"); rooms.leave("b");
    expect(log).toEqual([{ at: 65_000, how: "open", seconds: 60, end: "fire", game: { ...game, slain: 20 } }]);
    expect(readRecord(JSON.stringify(log[0]))).toEqual(log[0]);
    expect(readRecord("{\"at\":1}")).toBeNull();
  });

  it("writes a line for each run the same group plays", () => {
    const tell = (more = {}) => rooms.hear("a", { do: "tell", game: { heroes: ["magic", "melee"], day: 1, slain: 0, score: 0, direct: false, ...more } });
    for (const id of ["a", "b"]) rooms.hear(id, { do: "find", version: 1 });
    rooms.hear("a", { do: "close" });
    tell(); now = 10_000; tell({ fell: "fire" });
    now = 15_000; tell({ fell: "fire" });
    rooms.hear("a", { do: "close" }); tell({ day: 2 });
    now = 45_000; tell({ day: 2, fell: "hero" });
    rooms.leave("a");
    expect(log.map(({ end, seconds, game }) => [end, seconds, game?.day])).toEqual([["fire", 10, 1], ["hero", 30, 2]]);
  });

  it("writes down what each hero was played on, and never whose they were", () => {
    const phone = { device: "iphone", picture: "high", sharp: 3, auto: true } as const, deck = { device: "deck", picture: "low", sharp: 0, auto: false } as const;
    const tell = (more = {}) => rooms.hear("a", { do: "tell", game: { heroes: ["magic", "melee", "range"], day: 1, slain: 0, score: 0, direct: false, seats: ["b", "c", "a"], ...more } });
    for (const id of ["a", "b", "c"]) rooms.hear(id, { do: "find", version: 1 });
    // The host's word may come before the others'.
    rooms.hear("a", { do: "close", on: phone }); tell();
    rooms.hear("b", { do: "close", on: deck });
    rooms.hear("c", { do: "close", on: { device: "<b>", picture: "high", sharp: 3, auto: true } as never });
    tell({ fell: "fire" });
    // Someone who left has a bot in their place when the rest try again.
    rooms.leave("b"); tell(); tell({ fell: "fire" });
    expect(log.map(({ on }) => on)).toEqual([[deck, null, phone], [null, null, phone]]);
    expect(JSON.stringify(log)).not.toContain("seats");
    expect(readRecord(JSON.stringify(log[0]))).toEqual(log[0]);
    for (const bad of [null, { ...phone, sharp: 9 }, { ...phone, picture: "best" }]) expect(readPlayedOn(bad)).toBeNull();
    expect(readPlayedOn({ ...phone, name: "someone" })).toEqual(phone);
  });

  it("knows a host who left from a wait nobody answered", () => {
    rooms.hear("a", { do: "invite", version: 1 });
    now = 9000;
    rooms.leave("a");
    for (const id of ["b", "c"]) rooms.hear(id, { do: "find", version: 1 });
    rooms.hear("b", { do: "close" });
    rooms.hear("b", { do: "tell", game: { heroes: ["range", "melee"], day: 1, slain: 0, score: 0, direct: false } });
    expect(rooms.present).toEqual({ playing: 2, waiting: 0 });
    rooms.leave("b");
    expect(log.map(({ how, end, seconds }) => [how, end, seconds])).toEqual([["link", "nobody", 9], ["open", "left", 0]]);
  });

  it("shrugs at nonsense", () => {
    for (const wish of [null, {}, { do: "find" }, { do: "join", version: 1, code: { length: 5 } }, { do: "send", to: "a" }, 7]) expect(rooms.hear("a", wish as never)).toBe(false);
  });
});
