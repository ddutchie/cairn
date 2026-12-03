import { Platform, type ViewProps } from "react-native";
import { requireNativeView } from "expo";
import { requireOptionalNativeModule } from "expo-modules-core";
import type { ComponentType } from "react";

interface NativeArcadeNative {
  capabilities(): { metal: boolean; rayTracing: boolean };
}

const native = Platform.OS === "ios" ? requireOptionalNativeModule<NativeArcadeNative>("NativeArcade") : null;

/** Whether the native Metal arcade renderer is linked and this device can run it. */
export function nativeArcadeCapabilities(): { metal: boolean; rayTracing: boolean } {
  if (!native) return { metal: false, rayTracing: false };
  try {
    return native.capabilities();
  } catch {
    return { metal: false, rayTracing: false };
  }
}

export interface NativeArcadeViewProps extends ViewProps {
  /** Pauses the render loop and the simulation when false. */
  running?: boolean;
  /** The renderer's periodic timing report (frame pacing, GPU passes). */
  onReport?: (event: { nativeEvent: { message: string } }) => void;
  /** The renderer could not start (no Metal device, or the game script failed). */
  onError?: (event: { nativeEvent: { message: string } }) => void;
}

/**
 * The Metal renderer's view. For now it runs the Little Fire Night 8 fixture from the
 * prototype; the game/save/input bridge is the next step in docs/plans/native-metal-arcade.md.
 */
export const NativeArcadeView: ComponentType<NativeArcadeViewProps> | null = native
  ? requireNativeView<NativeArcadeViewProps>("NativeArcade")
  : null;
