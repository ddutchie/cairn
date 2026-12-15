interface VoicePlayer {
  play(): void;
  pause?(): void;
  replace(source: string): void;
  seekTo(seconds: number, before?: number, after?: number): Promise<void>;
  remove(): void;
  release(): void;
  addListener(event: "playbackStatusUpdate", listener: (status: { didJustFinish: boolean }) => void): { remove(): void };
}

interface Voice<P> {
  key: string;
  player: P;
  state: "playing" | "rewinding" | "ready";
  started: number;
  priority: number;
  unsubscribe: () => void;
}

// Allow a four-second cue plus its baked chamber tail and pitch jitter.
const STALLED_MS = 8_000;

/**
 * `remove()` only drops expo-audio's own reference. The native AVPlayer lives
 * until the JS object is collected unless `release()` is called too.
 */
export function disposePlayer(player: { remove(): void; release(): void }): void {
  player.remove();
  player.release();
}

/**
 * Effects may overlap. Only voices which have finished rewinding can be replayed.
 * A full pool loads the new sound into an existing player: iOS gives every
 * AVPlayer a thread of its own, and making them during play ran the app out.
 */
export class ArcadeVoices<P extends VoicePlayer> {
  private readonly voices = new Set<Voice<P>>();

  constructor(private readonly create: (source: string) => P, private readonly capacity = 16) {}

  play(key: string, source: () => string, configure?: (player: P) => void, priority = 1): boolean {
    const now = Date.now();
    let ready: Voice<P> | undefined;
    let interruptible: Voice<P> | undefined;
    let oldestIdle: Voice<P> | undefined;
    for (const voice of this.voices) {
      if (voice.state === "ready") {
        if (voice.key === key) ready = voice;
        oldestIdle ??= voice;
      } else if (now - voice.started > STALLED_MS) {
        // An interruption or a failed load may produce no end event.
        this.remove(voice);
      } else if (voice.priority < priority && (!interruptible || voice.priority < interruptible.priority)) {
        interruptible = voice;
      }
    }

    let reuse: Voice<P> | undefined;
    if (!ready && this.voices.size >= this.capacity) {
      reuse = oldestIdle ?? interruptible;
      if (!reuse) return false;
    }
    let voice = ready ?? reuse;
    try {
      if (reuse) {
        // A new record, so a rewind still pending for the old sound is ignored.
        this.voices.delete(reuse);
        reuse.unsubscribe();
        voice = this.add(key, reuse.player);
        reuse.player.pause?.();
        reuse.player.replace(source());
      }
      voice ??= this.add(key, this.create(source()));
      voice.state = "playing";
      voice.started = now;
      voice.priority = priority;
      this.voices.delete(voice);
      this.voices.add(voice);
      configure?.(voice.player);
      voice.player.play();
      return true;
    } catch {
      if (voice) this.remove(voice);
      return false;
    }
  }

  clear(): void {
    for (const voice of this.voices) this.remove(voice);
  }

  private add(key: string, player: P): Voice<P> {
    const voice: Voice<P> = { key, player, state: "playing", started: 0, priority: 1, unsubscribe: () => {} };
    this.voices.add(voice);
    const sub = player.addListener("playbackStatusUpdate", ({ didJustFinish }) => {
      if (didJustFinish && voice.state === "playing" && this.voices.has(voice)) {
        voice.state = "rewinding";
        void this.rewind(voice);
      }
    });
    voice.unsubscribe = () => sub.remove();
    return voice;
  }

  private async rewind(voice: Voice<P>): Promise<void> {
    try {
      await voice.player.seekTo(0, 0, 0);
      if (this.voices.has(voice)) voice.state = "ready";
    } catch {
      this.remove(voice);
    }
  }

  private remove(voice: Voice<P>): void {
    if (!this.voices.delete(voice)) return;
    voice.unsubscribe();
    // Stop it now: a released native player may otherwise finish its sound.
    try {
      voice.player.pause?.();
    } catch {
      // already gone
    }
    disposePlayer(voice.player);
  }
}
