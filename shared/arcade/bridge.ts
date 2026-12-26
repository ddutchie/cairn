/**
 * The message contract between the mobile app and a 3D arcade game runtime: the WebView runtime
 * (`scripts/arcade-play/gpu-arcade-standalone.ts`) and the native Metal one
 * (`mobile/modules/native-arcade/js/NativeGame.js`) speak it the same way, so the app's handling
 * (`WebViewArcadeView.tsx`) serves both.
 */

import type { GameTold } from "./little-fire/net/relay-log";
import type { AcousticEcho, AcousticReflection } from "./pixel/acoustics";
import { reflectedWeapon } from "./pixel/acoustics";
import type { AmbienceLevels } from "./pixel/ambience";
import type { ArcadeData } from "./pixel/arcade-data";
import type { ArcadeFx } from "./pixel/fx-settings";
import type { PixelHud } from "./pixel/hud";
import { isRunOver } from "./pixel/results";
import type { LittleFireCue } from "./pixel/sound";
import { musicChanged, type MusicLevels } from "./little-fire/systems/music";
import { FeedbackGate, type Pulse } from "./little-fire/feedback";
import type { CouchView } from "./little-fire/net/couch";
import type { RegistrySim } from "./registry";

export type Gpu3DGameId = "little-fire" | "powder-run" | "tideglass" | "astro-miner" | "wayfinder";

/** What the app hands a runtime to start a game. */
export interface ArcadeBootPayload {
  /** No workspace behind the game: A Little Fire makes up its own regions and foes for each run. */
  standalone?: boolean;
  id: Gpu3DGameId;
  width: number;
  height: number;
  viewW: number;
  viewH: number;
  k: number;
  hud: PixelHud;
  /** Input mode for the sim ("touch" on mobile, "pointer" on desktop). */
  inputMode?: "touch" | "pointer";
  best: number;
  /** The app can find other players (`LinkNews`). The highest number in a group runs the game for all. `auto`: find a group and play by itself, for tests. */
  link?: { rank: number; auto?: boolean };
  /** The second player's copy, where two share a screen (`net/couch.ts`). It makes no sound of its own but its menus'. */
  second?: boolean;
  calm: boolean;
  paused?: boolean;
  fx: ArcadeFx;
  data: ArcadeData;
  /** What the game last persisted (a Little Fire run), unchecked; the game decides whether to trust it. */
  save?: unknown;
}

/** The app's matchmaker to the game: who is there, and what they sent. A standalone A Little Fire only. */
export type LinkNews = { type: "link" } & (
  /** In a match, as `me`; `here` follows for each player as they connect. With a `code`, friends join by it, and it stays however long they take. */
  | { is: "found"; me: string; couch?: boolean; code?: string }
  | { is: "here" | "gone"; id: string }
  | { is: "got"; from: string; text: string }
  /** The link to this game is on the clipboard, or sent. */
  | { is: "shared" }
  /** Looking failed, or the match broke. `final`: trying again would not help. */
  | { is: "refused"; why: string; final?: boolean });

/** The game to the app's matchmaker. */
export type LinkWish = { type: "link" } & (
  /** Join the queue, or show the screen for inviting friends. Only apps with the same `version` may meet. */
  | { do: "find" | "invite"; version: number }
  /** Into the match with this code, and give out the link to it (browsers only). */
  | { do: "join"; version: number; code: string }
  | { do: "share"; code: string }
  /** From the host of a match with a code: how the run is going. */
  | { do: "tell"; game: GameTold }
  /** Two are here: look for a third while they choose. */
  | { do: "more"; version: number }
  /** Everyone is here: let nobody else in. */
  | { do: "close" }
  /** Out of the queue or the match. */
  | { do: "leave" }
  | { do: "send"; to: string; text: string; sure: boolean }
  /** For the console of a test run. */
  | { do: "log"; text: string });

/** Two players on one screen, to each copy of the game. */
export type CouchNews = { type: "couch" } & (
  /** A second controller has come or gone: the name of its button to join with. */
  | { is: "waiting"; button?: "A" | "OK" }
  /** Its player has pressed a button. */
  | { is: "knock" }
  /** How the screen is shared from now on; without a view, it no longer is. */
  | { is: "view"; side: 0 | 1; view?: CouchView });

/** From the first player's copy. */
export type CouchWish = { type: "couch" } & (
  /** There is a place for the second player: start their copy. */
  | { do: "open" }
  | { do: "view"; view: CouchView });

/** App → game. */
export type HostToGameMsg =
  | LinkNews
  | CouchNews
  | { type: "resize"; width: number; height: number; viewW: number; viewH: number; k: number; hud: PixelHud }
  | { type: "pause"; paused: boolean }
  | { type: "wake"; probe: number }
  | { type: "calm"; calm: boolean }
  | { type: "fx"; fx: Partial<ArcadeFx> }
  | { type: "audioStats"; lines: string[] }
  | { type: "copyResult"; id: number; ok: boolean };

/** Game → app. */
export type GameToHostMsg =
  | LinkWish
  | CouchWish
  | { type: "ready" }
  | { type: "frame"; probe: number }
  | { type: "impactEcho"; echo: AcousticEcho; audible: boolean; debug: boolean }
  | { type: "feedback"; pulses: Pulse[] }
  | { type: "soundCues"; list: LittleFireCue[]; priorities?: number[]; effectKeys?: string[] }
  | { type: "events"; list: string[]; priorities?: number[]; effectKeys?: string[]; reflection?: AcousticReflection }
  | { type: "acoustics"; space: string; tick: number; reflection: AcousticReflection | null }
  | { type: "best"; best: number }
  | { type: "over"; over: boolean; cleared?: string[] }
  | { type: "ambience"; ambience?: AmbienceLevels }
  | { type: "music"; music?: MusicLevels }
  | { type: "fxPatch"; patch: Partial<ArcadeFx> }
  | { type: "copy"; id: number; text: string }
  | { type: "save"; save: unknown };

export function ambienceChanged(a: AmbienceLevels | undefined, b: AmbienceLevels | undefined): boolean {
  if (a === b) return false;
  if (!a || !b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof AmbienceLevels>;
  for (const k of keys) {
    const x = a[k], y = b[k];
    if (typeof x === "string" || typeof y === "string") {
      if (x !== y) return true;
    } else if (Math.abs((x ?? 0) - (y ?? 0)) > 0.03) return true;
  }
  return false;
}

/** The sim fields the outbox reads beyond `RegistrySim` (Little Fire's audio extras). */
type OutboxSim = RegistrySim & {
  soundCues?: LittleFireCue[];
  music?: MusicLevels;
  weaponReflection?: AcousticReflection;
  acousticDebug?: { space: string; tick: number };
  impactEcho?: AcousticEcho;
};

export interface GameOutbox {
  /** After the frame's sim steps: events, sound cues, run over, best score, save. */
  afterSteps(fx: ArcadeFx, audible: boolean): void;
  /** After the frame draws: the impact echo the draw computed. */
  afterDraw(fx: ArcadeFx, paused: boolean): void;
  /** At most every 180 ms: the ambient sound bed, or none while quiet. */
  ambience(now: number, quiet: boolean): void;
  /** On pause: forget the ambience sent, so resuming sends it again; save now. */
  paused(): void;
  /** Saves the run now (the game decides whether anything changed). */
  persist(): void;
}

/** Turns what a sim produces each frame into `GameToHostMsg`s, the same way in every runtime. */
export function createGameOutbox(sim: OutboxSim, best: number, post: (msg: GameToHostMsg) => void, game?: Gpu3DGameId): GameOutbox {
  const feedback = game === "little-fire" ? new FeedbackGate() : undefined;
  let audioStyle: ArcadeFx["audioStyle"] | undefined;
  let vibration: boolean | undefined;
  let savedBest = best;
  let ended = false;
  let lastAmb: AmbienceLevels | undefined;
  let lastAmbAt = 0;
  let lastMusic: MusicLevels | undefined;
  const persist = () => sim.persist?.((save) => {
    post({ type: "save", save });
    return true;
  });
  return {
    afterSteps(fx, audible) {
      if (feedback && vibration !== undefined && vibration !== fx.vibration) {
        post({ type: "fxPatch", patch: { vibration: fx.vibration } });
      }
      if (feedback && audioStyle !== undefined && audioStyle !== fx.audioStyle) {
        post({ type: "fxPatch", patch: { audioStyle: fx.audioStyle } });
      }
      audioStyle = fx.audioStyle;
      vibration = fx.vibration;
      if (feedback && vibration && (sim.events.length || sim.soundCues?.length)) {
        const pulses = feedback.take(sim.events, sim.soundCues ?? [], Date.now());
        if (pulses) post({ type: "feedback", pulses });
      }
      if (sim.events.length) {
        const isShot = sim.events.some(reflectedWeapon);
        const reflection = isShot ? sim.weaponReflection : undefined;
        if (isShot && sim.acousticDebug && fx.debug3d === "acoustics") {
          post({ type: "acoustics", ...sim.acousticDebug, reflection: reflection ?? null });
        }
        post({ type: "events", list: sim.events.slice(), reflection: fx.acoustics ? reflection : undefined });
        sim.events.length = 0;
      }
      if (sim.soundCues?.length) {
        if (audible) post({ type: "soundCues", list: sim.soundCues.slice() });
        sim.soundCues.length = 0;
      }
      const over = isRunOver(sim);
      if (over !== ended) {
        ended = over;
        post({ type: "over", over, cleared: over && sim.cleared ? [...sim.cleared] : [] });
      }
      if (sim.best > savedBest) {
        savedBest = sim.best;
        post({ type: "best", best: savedBest });
      }
      persist();
    },
    afterDraw(fx, paused) {
      if (!sim.impactEcho) return;
      const echo = sim.impactEcho;
      sim.impactEcho = undefined;
      if (!paused) post({ type: "impactEcho", echo, audible: fx.acoustics, debug: fx.debug3d === "acoustics" });
    },
    ambience(now, quiet) {
      if (now - lastAmbAt <= 180) return;
      lastAmbAt = now;
      const next = quiet || ended ? undefined : sim.ambience;
      if (ambienceChanged(next, lastAmb)) {
        lastAmb = next ? { ...next } : undefined;
        post({ type: "ambience", ambience: lastAmb });
      }
      const nextMusic = quiet || ended ? undefined : sim.music;
      if (musicChanged(nextMusic, lastMusic)) {
        lastMusic = nextMusic ? { ...nextMusic } : undefined;
        post({ type: "music", music: lastMusic });
      }
    },
    paused() {
      lastAmb = undefined;
      lastMusic = undefined;
      sim.suspend?.();
      persist();
    },
    persist,
  };
}
