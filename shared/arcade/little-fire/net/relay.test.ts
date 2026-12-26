import { beforeEach, describe, expect, it } from "vitest";
import { isRoomCode, RelayRooms, ROOM_WAITS, type RelayNews } from "./relay";

let told: Record<string, RelayNews[]>, now: number, rooms: RelayRooms;
const last = (id: string) => told[id]?.at(-1);
const code = (id: string) => (told[id].find(n => n.is === "room") as { code: string }).code;
beforeEach(() => {
  told = {}; now = 0;
  let n = 0;
  rooms = new RelayRooms((id, news) => (told[id] ??= []).push(news), () => now, max => (n += 7) % max, 3);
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

  it("shrugs at nonsense", () => {
    for (const wish of [null, {}, { do: "find" }, { do: "join", version: 1, code: { length: 5 } }, { do: "send", to: "a" }, 7]) expect(rooms.hear("a", wish as never)).toBe(false);
  });
});
