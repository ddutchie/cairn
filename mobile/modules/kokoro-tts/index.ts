import { NativeModule, requireOptionalNativeModule } from "expo";

declare class KokoroTtsNativeModule extends NativeModule {
  /** Load the Kokoro ONNX model file. */
  load(path: string): Promise<void>;
  isLoaded(): boolean;
  unload(): void;
  /** One chunk: padded token ids, a 256-value style vector, speed. Resolves to float32 PCM bytes at 24 kHz. */
  synthesize(ids: Int32Array, style: Float32Array, speed: number): Promise<Uint8Array>;
  /** Hex SHA-256 of a file, to check a download. */
  sha256(path: string): Promise<string>;
}

/** The native module, or null when the build doesn't include it (Expo Go, web, Android). */
export const KokoroTts = requireOptionalNativeModule<KokoroTtsNativeModule>("KokoroTts");
