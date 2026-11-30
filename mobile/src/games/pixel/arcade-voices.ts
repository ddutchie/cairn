interface VoicePlayer {
  play(): void;
  pause?(): void;
  seekTo(seconds: number, before?: number, after?: number): Promise<void>;
  remove(): void;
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

const STALLED_MS = 5_000;

/** Effects may overlap. Only voices which have finished rewinding can be replayed. */
export class ArcadeVoices<P extends VoicePlayer> {
  private readonly voices = new Set<Voice<P>>();

  constructor(private readonly capacity = 16) {}

  play(key: string, create: () => P, configure?: (player: P) => void, priority = 1): boolean {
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

    if (!ready && this.voices.size >= this.capacity) {
      const replace = oldestIdle ?? interruptible;
      if (!replace) return false;
      this.remove(replace);
    }
    let voice = ready;
    try {
      if (!voice) {
        const player = create();
        const created: Voice<P> = { key, player, state: "playing", started: now, priority, unsubscribe: () => {} };
        voice = created;
        this.voices.add(created);
        const sub = player.addListener("playbackStatusUpdate", ({ didJustFinish }) => {
          if (didJustFinish && created.state === "playing" && this.voices.has(created)) {
            created.state = "rewinding";
            void this.rewind(created);
          }
        });
        created.unsubscribe = () => sub.remove();
      }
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
    voice.player.remove();
  }
}
