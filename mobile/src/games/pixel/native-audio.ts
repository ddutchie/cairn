import { useEffect, useRef } from "react";
import { nativeArcadeAudio } from "@modules/native-arcade";
import type { GameToHostMsg } from "@cairn/shared/arcade/bridge";
import { effectKey, nativeEffectKeys } from "@cairn/shared/arcade/little-fire/audio-style";
import { arcadeFx, subscribeArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { reflectedWeapon, remainingEchoDelay } from "@cairn/shared/arcade/pixel/acoustics";
import { releaseArcadeSounds } from "./arcade-audio";
import { releaseArcadeMusic } from "./arcade-music";

let nextSession = 0;

type AudioMessage = Extract<GameToHostMsg, { type: "ambience" | "music" | "events" | "soundCues" | "impactEcho" }>;

/** Keep Expo playing until the native graph and its synthesis worker are ready.
 * The outbox only sends changed levels, so replay the current loops on handoff. */
export function useNativeAudio(enabled: boolean, headTracking: boolean, runtime: string) {
  const active = useRef<((message: object) => void) | null>(null);
  const loops = useRef(new Map<string, AudioMessage>());
  const tracking = useRef(headTracking);

  useEffect(() => {
    tracking.current = headTracking;
    active.current?.({ type: "fx", fx: { headTracking } });
  }, [headTracking]);

  useEffect(() => {
    loops.current.clear();
  }, [runtime]);

  useEffect(() => {
    const audio = nativeArcadeAudio;
    if (!enabled || !audio) return;
    const id = ++nextSession;
    let closed = false;
    const send = (message: object) => {
      void audio.audioMessage(id, JSON.stringify(message)).catch(error => console.warn("Native arcade audio message failed", error));
    };
    const settings = () => {
      const { sfxVolume, ambienceVolume, musicVolume } = arcadeFx();
      send({ type: "fx", fx: { sfxVolume, ambienceVolume, musicVolume, headTracking: tracking.current } });
    };
    let unsubscribe: (() => void) | undefined;
    void audio.startAudio(id).then(ready => {
      if (closed || !ready) return;
      releaseArcadeSounds();
      releaseArcadeMusic();
      active.current = send;
      settings();
      unsubscribe = subscribeArcadeFx(settings);
      for (const message of loops.current.values()) send(message);
    }).catch(error => console.warn("Native arcade audio unavailable", error));
    return () => {
      closed = true;
      unsubscribe?.();
      active.current = null;
      void audio.stopAudio(id);
    };
  }, [enabled, runtime]);

  // True once handed to the native graph. There is deliberately no per-cue
  // Expo fallback after this point: session health is gated at startAudio
  // (a failed audio script keeps active.current null and Expo keeps playing),
  // and a failed individual render only loses one transient cue, which the
  // engine counts as a stale effect for --audio-watch instead of replaying late.
  function play(msg: AudioMessage): boolean {
    if (msg.type === "music" || msg.type === "ambience") loops.current.set(msg.type, msg);
    const send = active.current;
    if (!send) return false;
    if (msg.type === "events" || msg.type === "soundCues") {
      // Metal supplies the keys. WebGL leaves buffer selection to the host.
      send(msg.effectKeys ? msg : { ...msg, ...nativeEffectKeys(msg.list) });
      if (msg.type === "events" && msg.reflection) {
        for (const event of msg.list) {
          const dry = reflectedWeapon(event);
          if (dry) send({ type: "echo", event: effectKey(dry), ...msg.reflection });
        }
      }
    } else if (msg.type === "impactEcho") {
      const { event, gain, reflection } = msg.echo;
      const delayMs = remainingEchoDelay(msg.echo);
      if (msg.audible && delayMs !== undefined) {
        // Style the dry tail like the direct cue; the native cache is keyed by event.
        send({ type: "echo", event: effectKey(event), delayMs, gain: gain * reflection.gain, pan: reflection.pan });
      }
    } else send(msg);
    return true;
  }

  return { active, play };
}
