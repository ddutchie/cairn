/**
 * Typed renderer client for the macOS native Metal arcade bridge (`arcade:*`).
 */

import type {
  NativeArcadeCreateInput,
  NativeArcadeErrorEvent,
  NativeArcadeFrameInput,
  NativeArcadeMessageEvent,
  NativeArcadePerfEvent,
} from "../../../shared/types/arcade";
import { domainCall, hasElectron, type ElectronApi } from "./client";

type ArcadeApi = NonNullable<ElectronApi["arcade"]>;
const arcade = <T>(fn: (api: ArcadeApi) => Promise<T>) => domainCall("arcade", fn);

export const arcadeClient = {
  isAvailable: () => hasElectron("arcade"),
  capabilities: () => arcade((a) => a.capabilities()),
  create: (req: NativeArcadeCreateInput) => arcade((a) => a.create(req)),
  setFrame: (req: NativeArcadeFrameInput) => arcade((a) => a.setFrame(req)),
  setRunning: (req: { handle: number; running: boolean }) => arcade((a) => a.setRunning(req)),
  setCap60: (req: { handle: number; cap60: boolean }) => arcade((a) => a.setCap60(req)),
  command: (req: { handle: number; json: string }) => arcade((a) => a.command(req)),
  key: (req: { handle: number; code: string; down: boolean }) => arcade((a) => a.key(req)),
  destroy: (req: { handle: number }) => arcade((a) => a.destroy(req)),
  onMessage: (cb: (e: NativeArcadeMessageEvent) => void): (() => void) =>
    window.electron?.arcade?.onMessage?.(cb) ?? (() => {}),
  onPerf: (cb: (e: NativeArcadePerfEvent) => void): (() => void) =>
    window.electron?.arcade?.onPerf?.(cb) ?? (() => {}),
  onError: (cb: (e: NativeArcadeErrorEvent) => void): (() => void) =>
    window.electron?.arcade?.onError?.(cb) ?? (() => {}),
};
