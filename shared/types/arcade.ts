/**
 * Shared IPC wire types for the macOS native Metal arcade renderer.
 */

export interface NativeArcadeCapabilities {
  metal: boolean;
  rayTracing: boolean;
}

export interface NativeArcadeCreateInput {
  bootJson: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cap60?: boolean;
}

export interface NativeArcadeFrameInput {
  handle: number;
  x: number;
  y: number;
  width: number;
  height: number;
  visible: boolean;
}

export interface NativeArcadePerfPayload {
  fps: number;
  jsMs: number;
  uploadMs: number;
  gpuMs: number;
  quality: "low" | "balanced" | "high";
  thermal: number;
  rt: boolean;
  width: number;
  height: number;
  renderW?: number;
  renderH?: number;
  outW?: number;
  outH?: number;
  taa?: boolean;
  taau?: boolean;
  taauPct?: number;
  crisp?: number;
  missed?: number;
  instances: number;
  report: string;
}

export interface NativeArcadeMessageEvent {
  handle: number;
  json: string;
}

export interface NativeArcadePerfEvent {
  handle: number;
  perf: NativeArcadePerfPayload;
}

export interface NativeArcadeErrorEvent {
  handle: number;
  message: string;
}
