import type { EventEmitter } from "node:events";
import { expect, it, vi } from "vitest";
import { makeSessionProjection } from "../../shared/agent/session-projection";
import { sessionApi } from "./session";

vi.mock("electron", async () => {
  const { EventEmitter } = await import("node:events");
  return { ipcRenderer: new EventEmitter() };
});

it("shares one Electron listener across session subscribers and disconnects on last cleanup", async () => {
  const ipcRenderer = (await import("electron")).ipcRenderer as unknown as EventEmitter;
  const projection = makeSessionProjection("session", "title", { title: "Updated" });
  const callback = vi.fn();
  const unsubscribe = Array.from({ length: 15 }, () => sessionApi.session.onProjection(callback));
  const unsubscribeEvent = sessionApi.session.onEvent(vi.fn());

  expect(ipcRenderer.listenerCount("session:projection")).toBe(1);
  expect(ipcRenderer.listenerCount("session:event")).toBe(1);
  unsubscribe[0]();
  unsubscribe[0]();
  ipcRenderer.emit("session:projection", {}, projection);
  expect(callback).toHaveBeenCalledTimes(14);
  expect(callback).toHaveBeenCalledWith(projection);

  for (const stop of unsubscribe.slice(1)) stop();
  unsubscribeEvent();
  expect(ipcRenderer.listenerCount("session:projection")).toBe(0);
  expect(ipcRenderer.listenerCount("session:event")).toBe(0);

  const stop = sessionApi.session.onProjection(callback);
  expect(ipcRenderer.listenerCount("session:projection")).toBe(1);
  ipcRenderer.emit("session:projection", {}, projection);
  expect(callback).toHaveBeenCalledTimes(15);
  stop();
});
