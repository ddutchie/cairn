import { Platform, type ViewProps } from "react-native";
import { requireNativeView } from "expo";
import { requireOptionalNativeModule } from "expo-modules-core";
import type { ComponentType, Ref } from "react";

interface NativeAudio {
  startAudio(id: number): Promise<boolean>;
  audioMessage(id: number, json: string): Promise<void>;
  stopAudio(id: number): Promise<void>;
}

interface NativeArcadeNative extends NativeAudio {
  capabilities(): { metal: boolean; rayTracing: boolean; headTracking?: boolean };
}

const native = Platform.OS === "ios" ? requireOptionalNativeModule<NativeArcadeNative>("NativeArcade") : null;

/** Older installed binaries keep using Expo Audio after an OTA update. */
export const nativeArcadeAudio: NativeAudio | null = native?.startAudio ? native : null;

/** Games the native Metal renderer currently supports. */
export const NATIVE_ARCADE_GAMES: ReadonlySet<string> = new Set(["little-fire", "powder-run", "tideglass", "astro-miner", "wayfinder"]);

/** Whether the native Metal arcade renderer is linked and this device can run it. */
export function nativeArcadeCapabilities(): { metal: boolean; rayTracing: boolean; headTracking?: boolean } {
  if (!native) return { metal: false, rayTracing: false };
  try {
    return native.capabilities();
  } catch {
    return { metal: false, rayTracing: false };
  }
}

export interface NativeArcadeViewRef {
  /** Send a JSON-encoded `HostToGameMsg` to the game running in JavaScriptCore. */
  command(json: string): Promise<void>;
}

export interface NativeArcadePerfStats {
  fps: number;
  jsMs: number;
  uploadMs: number;
  gpuMs: number;
  /** With `--frame-gen`: real and generated presents a second (0 when off). */
  realFps?: number;
  genFps?: number;
  /** P95 GPU ms of the interpolation pass alone. */
  genMs?: number;
  quality: string;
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

export interface NativeArcadeViewProps extends ViewProps {
  ref?: Ref<NativeArcadeViewRef>;
  /** JSON-encoded `ArcadeBootPayload` (or `""` for the Night 8 prototype fixture). */
  boot: string;
  /** Pauses the render loop and the simulation when false. */
  running?: boolean;
  /** Caps display refresh pacing to 60 Hz instead of 120 Hz ProMotion. */
  cap60?: boolean;
  /** A JSON-encoded `GameToHostMsg` posted from the game. */
  onMessage?: (event: { nativeEvent: { data: string } }) => void;
  /** The renderer's periodic timing report (frame pacing, GPU passes). */
  onReport?: (event: { nativeEvent: { message: string } }) => void;
  /** Structured per-second Metal telemetry for the performance overlay. */
  onPerf?: (event: { nativeEvent: NativeArcadePerfStats }) => void;
  /** The renderer could not start (no Metal device, or the game script failed). */
  onError?: (event: { nativeEvent: { message: string } }) => void;
}

/** The Metal renderer's view. Runs the shared game sim in JavaScriptCore and draws with Metal. */
export const NativeArcadeView: ComponentType<NativeArcadeViewProps> | null = native
  ? requireNativeView<NativeArcadeViewProps>("NativeArcade")
  : null;
