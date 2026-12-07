/**
 * Renders A Little Fire's music tracks and stingers off the main thread (a track
 * takes 0.3–0.4 s even with a JIT). One request at a time; replies with the PCM.
 */

import { renderMusicStinger, renderMusicTrack, type MusicStingerId, type MusicTrackId } from "@cairn/shared/arcade/little-fire/music";

export type MusicRenderRequest = { id: string; kind: "track" | "stinger" };
export type MusicRenderResponse = { id: string; rate: number; left: Float32Array; right: Float32Array } | { id: string; error: string };

// Typed locally: the renderer's tsconfig uses the DOM lib (see force-layout.worker.ts).
const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<MusicRenderRequest>) => void) | null;
  postMessage(msg: MusicRenderResponse, transfer?: Transferable[]): void;
};

scope.onmessage = (ev) => {
  const { id, kind } = ev.data;
  try {
    const pcm = kind === "track" ? renderMusicTrack(id as MusicTrackId) : renderMusicStinger(id as MusicStingerId);
    scope.postMessage({ id, rate: pcm.rate, left: pcm.left, right: pcm.right }, [pcm.left.buffer, pcm.right.buffer]);
  } catch (e) {
    scope.postMessage({ id, error: e instanceof Error ? e.message : String(e) });
  }
};
