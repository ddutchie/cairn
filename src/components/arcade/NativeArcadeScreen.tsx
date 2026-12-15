"use client";

/**
 * Hosts a 3D arcade game inside the macOS native Metal `NativeGameView` subview.
 *
 * The native `NSView` sits over this container's bounding rect (tracked via
 * `ResizeObserver`). Game logic runs inside JavaScriptCore in the native addon
 * and renders via Metal + hardware ray tracing, while audio, saves, best scores
 * and run results flow back over the `arcade:*` IPC bridge.
 */

import { useEffect, useRef, useState } from "react";
import type { ArcadeBootPayload, GameToHostMsg, Gpu3DGameId, HostToGameMsg } from "@cairn/shared/arcade/bridge";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import type { MusicLevels } from "@cairn/shared/arcade/little-fire/systems/music";
import { arcadeFx, setArcadeFx, setArcadeScreenScale, subscribeArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { clearedTasks, type ClearedTask } from "@cairn/shared/arcade/pixel/results";
import { GAME_REGISTRY } from "@cairn/shared/arcade/registry";
import type { NativeArcadePerfPayload } from "../../../shared/types/arcade";
import { arcadeClient } from "@/lib/ipc/arcade";
import { storage } from "@/lib/storage";
import { useCairnStore } from "@/store";
import { AmbiencePlayer } from "./ambience";
import { MusicPlayer, withStingers } from "./music";
import type { ArcadeData } from "./data";
import { bestKey, loadBest } from "./PixelScreen";
import { RunResults } from "./RunResults";
import { monitorFireAudio, playEvents, playImpactEcho, playSound, setSoundPaused } from "./sound";

function saveKeyFor(id: Gpu3DGameId): string | null {
  const entry = GAME_REGISTRY[id];
  if (!entry.saveKey) return null;
  return entry.saveScope === "workspace"
    ? `${entry.saveKey}:${useCairnStore.getState().activeWorkspaceId ?? "none"}`
    : entry.saveKey;
}

/** Floating UI that renders in a portal outside the game box. */
const OVERLAY_SELECTOR =
  '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[role="tooltip"],[data-radix-popper-content-wrapper]';

/** Whether any open overlay outside `box` overlaps the game's rect. */
function overlayOver(box: HTMLElement, r: DOMRect): boolean {
  for (const el of document.querySelectorAll<HTMLElement>(OVERLAY_SELECTOR)) {
    if (box.contains(el) || el.contains(box)) continue;
    const o = el.getBoundingClientRect();
    if (o.width < 1 || o.height < 1) continue;
    if (o.right > r.left && o.left < r.right && o.bottom > r.top && o.top < r.bottom) return true;
  }
  return false;
}

export function NativeArcadeScreen({
  id,
  data,
  cap60,
  occluded = false,
  onExit,
  onOpenTask,
  onPerf,
  onFallback,
}: {
  id: Gpu3DGameId;
  data: ArcadeData;
  cap60: boolean;
  /** True while an HTML popover/modal overlaps the game pane — hides the native NSView so it doesn't cover the menu. */
  occluded?: boolean;
  onExit?: () => void;
  onOpenTask?: (id: string) => void;
  onPerf?: (perf: NativeArcadePerfPayload | null) => void;
  /** Called if the native Metal view fails to initialise so the parent can fall back to WebGL2. */
  onFallback?: () => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<number | null>(null);
  const exitRef = useRef(onExit);
  const perfRef = useRef(onPerf);
  const fallbackRef = useRef(onFallback);
  const occludedRef = useRef(occluded);
  const [results, setResults] = useState<ClearedTask[] | null>(null);
  const resultsRef = useRef<ClearedTask[] | null>(null);

  useEffect(() => {
    exitRef.current = onExit;
  }, [onExit]);
  useEffect(() => {
    perfRef.current = onPerf;
  }, [onPerf]);
  useEffect(() => {
    fallbackRef.current = onFallback;
  }, [onFallback]);

  const syncFrame = () => {
    const h = handleRef.current;
    const box = boxRef.current;
    if (h == null || !box) return;
    const r = box.getBoundingClientRect();
    if (r.width >= 2 && r.height >= 2) {
      const pointScale = Math.max(1, Math.min(Math.round(r.height / 320), Math.floor(r.width / 160)));
      setArcadeScreenScale(pointScale * (window.devicePixelRatio || 1));
    }
    const visible =
      !occludedRef.current && !overlayOver(box, r) && resultsRef.current == null && r.width >= 2 && r.height >= 2;
    void arcadeClient.setFrame({
      handle: h,
      x: r.left,
      y: r.top,
      width: r.width,
      height: r.height,
      visible,
    });
  };

  useEffect(() => {
    occludedRef.current = occluded;
    syncFrame();
  }, [occluded]);

  useEffect(() => {
    resultsRef.current = results;
    syncFrame();
  }, [results]);

  useEffect(() => {
    const h = handleRef.current;
    if (h != null) {
      void arcadeClient.setCap60({ handle: h, cap60 });
    }
  }, [cap60]);

  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;

    let disposed = false;
    let best = loadBest(id);
    const saveKey = saveKeyFor(id);
    const ambience = new AmbiencePlayer();
    const music = new MusicPlayer();
    let latestAmbience: AmbienceLevels | undefined;
    let latestMusic: MusicLevels | undefined;
    let ended = false;
    let paused = false;

    const sendCommand = (msg: HostToGameMsg) => {
      const h = handleRef.current;
      if (h == null) return;
      void arcadeClient.command({ handle: h, json: JSON.stringify(msg) });
    };

    const stopAudioMonitor = id === "little-fire"
      ? monitorFireAudio(lines => sendCommand({ type: "audioStats", lines })) : undefined;
    const ambienceTimer = window.setInterval(() => {
      ambience.update(latestAmbience, paused || ended);
      music.update(latestMusic, paused || ended);
    }, 120);

    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onReduceMotion = () => sendCommand({ type: "calm", calm: !!reduceMotion?.matches });
    reduceMotion?.addEventListener("change", onReduceMotion);

    const unsubFx = subscribeArcadeFx(() => {
      sendCommand({ type: "fx", fx: arcadeFx() });
    });

    const unsubMessage = arcadeClient.onMessage(({ handle, json }) => {
      if (disposed || handle !== handleRef.current) return;
      let msg: GameToHostMsg;
      try {
        msg = JSON.parse(json) as GameToHostMsg;
      } catch {
        return;
      }
      switch (msg.type) {
        case "events":
          playEvents(withStingers(music, msg.list, paused), msg.reflection);
          break;
        case "soundCues":
          for (const cue of msg.list) {
            playSound(cue.event, { gain: cue.gain, pan: cue.pan, muffle: cue.muffle });
          }
          break;
        case "impactEcho":
          if (msg.audible) playImpactEcho(msg.echo);
          if (msg.debug) console.debug("Arcade impact acoustics", msg.echo);
          break;
        case "ambience":
          latestAmbience = msg.ambience;
          ambience.update(latestAmbience, paused || ended);
          break;
        case "music":
          latestMusic = msg.music;
          break;
        case "best":
          if (msg.best > best) {
            best = msg.best;
            storage.set(bestKey(id), best);
          }
          break;
        case "save":
          if (saveKey) {
            if (msg.save === null) storage.delete(saveKey);
            else storage.set(saveKey, msg.save);
          }
          break;
        case "over": {
          ended = msg.over;
          const titles = msg.over && msg.cleared?.length ? clearedTasks(msg.cleared, data) : [];
          setResults(titles.length ? titles : null);
          break;
        }
        case "fxPatch":
          setArcadeFx(msg.patch);
          break;
        case "copy":
          navigator.clipboard
            ?.writeText(msg.text)
            .then(() => sendCommand({ type: "copyResult", id: msg.id, ok: true }))
            .catch(() => sendCommand({ type: "copyResult", id: msg.id, ok: false }));
          break;
        default:
          break;
      }
    });

    const unsubPerf = arcadeClient.onPerf(({ handle, perf }) => {
      if (disposed || handle !== handleRef.current) return;
      perfRef.current?.(perf);
    });

    const unsubError = arcadeClient.onError(({ handle, message }) => {
      if (disposed || handle !== handleRef.current) return;
      console.warn(`[arcade] native Metal error (${id}): ${message}`);
      fallbackRef.current?.();
    });

    const onVisibility = () => {
      const hidden = document.hidden;
      paused = hidden;
      setSoundPaused(hidden);
      const h = handleRef.current;
      if (h != null) void arcadeClient.setRunning({ handle: h, running: !hidden });
    };
    document.addEventListener("visibilitychange", onVisibility);

    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const down = e.type === "keydown";
      if (down && !e.repeat && e.code === "Escape") {
        e.preventDefault();
        exitRef.current?.();
        return;
      }
      const h = handleRef.current;
      if (h != null && !occludedRef.current) {
        if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
          e.preventDefault();
        }
        void arcadeClient.key({ handle: h, code: e.code, down });
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);

    // The Metal view is a native layer above the page: hide it while a portalled
    // menu, dialog, tooltip or popover overlaps the game so it isn't buried.
    let overlayRaf = 0;
    const overlays = new MutationObserver(() => {
      if (overlayRaf) return;
      overlayRaf = requestAnimationFrame(() => {
        overlayRaf = 0;
        syncFrame();
      });
    });
    overlays.observe(document.body, { childList: true, subtree: true });

    const ro = new ResizeObserver(() => syncFrame());
    ro.observe(box);
    window.addEventListener("resize", syncFrame);

    // Boot the native Metal view on the next layout frame so bounding rect is settled.
    const rect = box.getBoundingClientRect();
    const scale = Math.max(1, Math.min(Math.round(rect.height / 320), Math.floor(rect.width / 160)));
    const gameW = Math.max(180, Math.round(rect.width / scale));
    const gameH = Math.max(200, Math.round(rect.height / scale));
    const boot: ArcadeBootPayload = {
      id,
      width: gameW,
      height: gameH,
      viewW: rect.width,
      viewH: rect.height,
      k: scale,
      hud: NO_HUD,
      inputMode: "pointer",
      best,
      calm: !!reduceMotion?.matches,
      fx: arcadeFx(),
      data,
      save: saveKey ? storage.get<unknown>(saveKey) : undefined,
    };

    arcadeClient
      .create({
        bootJson: JSON.stringify(boot),
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        cap60,
      })
      .then(({ handle }) => {
        if (disposed) {
          void arcadeClient.destroy({ handle });
          return;
        }
        handleRef.current = handle;
        syncFrame();
      })
      .catch((err) => {
        if (disposed) return;
        console.warn(`[arcade] failed to start native Metal view (${id}):`, err);
        fallbackRef.current?.();
      });

    return () => {
      disposed = true;
      stopAudioMonitor?.();
      window.clearInterval(ambienceTimer);
      ambience.stop();
      music.stop();
      setSoundPaused(false);
      reduceMotion?.removeEventListener("change", onReduceMotion);
      unsubFx();
      unsubMessage();
      unsubPerf();
      unsubError();
      document.removeEventListener("visibilitychange", onVisibility);
      overlays.disconnect();
      cancelAnimationFrame(overlayRaf);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      ro.disconnect();
      window.removeEventListener("resize", syncFrame);
      perfRef.current?.(null);
      const h = handleRef.current;
      handleRef.current = null;
      if (h != null) {
        void arcadeClient.destroy({ handle: h });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reboot only when game id or data changes
  }, [id, data]);

  return (
    <div ref={boxRef} className="relative flex flex-1 min-h-0 min-w-0 items-center justify-center overflow-hidden bg-[var(--background)]">
      {results && onOpenTask && <RunResults tasks={results} onOpen={onOpenTask} />}
    </div>
  );
}
