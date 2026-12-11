import { EventEmitter } from "events";
import { beforeEach, describe, expect, it, vi } from "vitest";

const started = new Set<number>();
let nextId = 1;
vi.mock("electron", () => ({
  powerSaveBlocker: {
    start: vi.fn(() => {
      const id = nextId++;
      started.add(id);
      return id;
    }),
    stop: vi.fn((id: number) => started.delete(id)),
    isStarted: (id: number) => started.has(id),
  },
  systemPreferences: {},
}));

import { isKeepingAwake, setKeepAwake } from "./system";

function fakeWindow(id: number) {
  const emitter = new EventEmitter();
  return { id, once: (event: string, fn: () => void) => emitter.once(event, fn), emit: (e: string) => emitter.emit(e) };
}

describe("keep-awake", () => {
  beforeEach(() => {
    for (const w of [1, 2, 3, 4, 5].map(fakeWindow)) setKeepAwake(w, false);
  });

  it("holds the computer awake while voice is on and lets go when it's off", () => {
    const w = fakeWindow(1);
    setKeepAwake(w, true);
    setKeepAwake(w, true);
    expect(started.size).toBe(1);
    setKeepAwake(w, false);
    expect(isKeepingAwake()).toBe(false);
  });

  it("lets go when the window closes, crashes or reloads without saying off", () => {
    for (const event of ["destroyed", "render-process-gone", "did-finish-load"]) {
      const w = fakeWindow(2);
      setKeepAwake(w, true);
      expect(isKeepingAwake()).toBe(true);
      w.emit(event);
      expect(isKeepingAwake()).toBe(false);
    }
  });

  it("stays awake while another window still wants it", () => {
    const a = fakeWindow(3);
    const b = fakeWindow(4);
    setKeepAwake(a, true);
    setKeepAwake(b, true);
    a.emit("destroyed");
    expect(isKeepingAwake()).toBe(true);
    setKeepAwake(b, false);
    expect(isKeepingAwake()).toBe(false);
  });
});
