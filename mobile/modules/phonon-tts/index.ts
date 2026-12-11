import { NativeModule, requireOptionalNativeModule } from "expo";

declare class PhononTtsNativeModule extends NativeModule {
  /** Check the downloaded model archive against its SHA-256 and unpack it into `directory`. */
  install(zipPath: string, sha256: string, directory: string): Promise<void>;
  /** Load the models. The first load after an install also compiles them for this phone. */
  load(directory: string): Promise<void>;
  unload(): Promise<void>;
  /** Speak `text` in `voice`. Resolves to mono float32 PCM bytes at 24 kHz. */
  synthesize(text: string, voice: string): Promise<Uint8Array>;
}

/** The native module, or null when the build doesn't include it (Expo Go, web, Android). */
export const PhononTts = requireOptionalNativeModule<PhononTtsNativeModule>("PhononTts");
