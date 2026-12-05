/** Native Metal arcade (macOS) bridge. */

import { invokeContract, onIpcEvent } from "./ipc";
import type {
  NativeArcadeCreateInput,
  NativeArcadeErrorEvent,
  NativeArcadeFrameInput,
  NativeArcadeMessageEvent,
  NativeArcadePerfEvent,
} from "../../shared/types/arcade";

export const arcadeApi = {
  arcade: {
    capabilities: () => invokeContract("arcade:capabilities"),
    create: (req: NativeArcadeCreateInput) => invokeContract("arcade:create", req),
    setFrame: (req: NativeArcadeFrameInput) => invokeContract("arcade:setFrame", req),
    setRunning: (req: { handle: number; running: boolean }) => invokeContract("arcade:setRunning", req),
    setCap60: (req: { handle: number; cap60: boolean }) => invokeContract("arcade:setCap60", req),
    command: (req: { handle: number; json: string }) => invokeContract("arcade:command", req),
    key: (req: { handle: number; code: string; down: boolean }) => invokeContract("arcade:key", req),
    destroy: (req: { handle: number }) => invokeContract("arcade:destroy", req),
    onMessage: (cb: (e: NativeArcadeMessageEvent) => void) => onIpcEvent("arcade:message", cb),
    onPerf: (cb: (e: NativeArcadePerfEvent) => void) => onIpcEvent("arcade:perf", cb),
    onError: (cb: (e: NativeArcadeErrorEvent) => void) => onIpcEvent("arcade:error", cb),
  },
} as const;
