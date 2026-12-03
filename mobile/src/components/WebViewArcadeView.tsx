import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import * as Clipboard from "expo-clipboard";
import { useIsFocused, useRouter } from "expo-router";
import { GamePauseContext } from "@/components/game-pause";
import { RunResultsCard } from "@/components/RunResultsCard";
import { getMeta, setMeta } from "@/db";
import { playArcadeImpactEcho, playArcadeSound, releaseArcadeSounds, updateArcadeAmbience } from "@/games/pixel/arcade-audio";
import { hudFromInsets } from "@/games/pixel/hud";
import { useModalOpenHaptic } from "@/haptics";
import { useCornerSafeInsets } from "@/lib/use-corner-safe-insets";
import { useMotion } from "@/lib/use-motion";
import { GPU_ARCADE_HTML } from "@/webview-assets/gpu-arcade-assets";
import { releaseWebViewFrameRate, unlockWebViewFrameRate } from "@modules/webview-frame-rate";
import type { LittleFireCue } from "@cairn/shared/arcade/pixel/sound";
import type { AcousticEcho, AcousticReflection } from "@cairn/shared/arcade/pixel/acoustics";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import type { ArcadeData } from "@cairn/shared/arcade/pixel/arcade-data";
import { arcadeFx, type ArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { saveArcadeFx } from "@/games/pixel/arcade-fx";
import { INK } from "@cairn/shared/arcade/pixel/painter";
import { clearedTasks, type ClearedTask } from "@cairn/shared/arcade/pixel/results";

export type Gpu3DGameId = "little-fire" | "powder-run" | "tideglass" | "astro-miner" | "wayfinder";

const MIN_GAME_W = 160;
const TARGET_GAME_H = 320;
const MAX_BOTTOM_RESERVE = 12;

/** A game's stored save, or null; an empty value is a cleared save. */
function loadSave(key: string | null): unknown {
  if (!key) return null;
  try {
    const raw = getMeta(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function loadBest(key: string): number {
  const n = parseInt(getMeta(key) ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Full-screen WKWebView host for the 5 3D arcade games on mobile.
 * Runs the game in Safari's Nitro JIT + Metal-backed WebGL2 (`PortRenderer`)
 * with Canvas2D HUD overlays, keeping the same fold/unfold resize, safe-area
 * HUD insets, haptics, audio, ambience, pause, best score and results card as
 * `PixelGameView`.
 */
export function WebViewArcadeView({
  id,
  bestKey,
  saveKey = null,
  data,
  onEvent,
}: {
  id: Gpu3DGameId;
  bestKey: string;
  /** Where the game's save is kept in meta (a Little Fire run), or null for games that keep nothing. */
  saveKey?: string | null;
  data: ArcadeData;
  onEvent: (e: string) => void;
}) {
  useModalOpenHaptic();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  return (
    <View
      style={styles.root}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        if (width <= 0 || height <= 0) return;
        setSize((prev) => (prev && prev.w === width && prev.h === height ? prev : { w: width, h: height }));
      }}
    >
      {size ? <WebHost id={id} bestKey={bestKey} saveKey={saveKey} data={data} onEvent={onEvent} width={size.w} height={size.h} /> : null}
    </View>
  );
}

type WebToNativeMsg =
  | { type: "ready" }
  | { type: "frame"; probe: number }
  | { type: "impactEcho"; echo: AcousticEcho; audible: boolean; debug: boolean }
  | { type: "soundCues"; list: LittleFireCue[] }
  | { type: "events"; list: string[]; reflection?: AcousticReflection }
  | { type: "acoustics"; space: string; tick: number; reflection: AcousticReflection | null }
  | { type: "best"; best: number }
  | { type: "over"; over: boolean; cleared?: string[] }
  | { type: "ambience"; ambience?: AmbienceLevels }
  | { type: "fxPatch"; patch: Partial<ArcadeFx> }
  | { type: "copy"; id: number; text: string }
  | { type: "save"; save: unknown };

function WebHost({
  id,
  bestKey,
  saveKey,
  data,
  onEvent,
  width,
  height,
}: {
  id: Gpu3DGameId;
  bestKey: string;
  saveKey: string | null;
  data: ArcadeData;
  onEvent: (e: string) => void;
  width: number;
  height: number;
}) {
  const safe = useCornerSafeInsets({ maxBottom: MAX_BOTTOM_RESERVE });
  const motion = useMotion();
  const router = useRouter();
  const { paused, setPaused } = useContext(GamePauseContext);
  const [background, setBackground] = useState(AppState.currentState !== "active");
  const [results, setResults] = useState<ClearedTask[] | null>(null);
  const webRef = useRef<WebView>(null);
  // The game holds the panel at 120 Hz while open (see unlockWebViewFrameRate); let it go on close.
  useEffect(() => releaseWebViewFrameRate, []);
  const [webKey, setWebKey] = useState(0);
  const terminated = useRef(false);
  const probe = useRef(0);
  const wakeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ambience = useRef<AmbienceLevels | undefined>(undefined);
  const clearWakeTimer = useCallback(() => {
    clearTimeout(wakeTimer.current);
    wakeTimer.current = undefined;
  }, []);
  const remount = useCallback(() => {
    clearWakeTimer();
    ambience.current = undefined;
    releaseArcadeSounds();
    setResults(null);
    setWebKey((key) => key + 1);
  }, [clearWakeTimer]);

  const k = Math.max(1, Math.min(Math.round(height / TARGET_GAME_H), Math.floor(width / MIN_GAME_W)));
  const gw = Math.ceil(width / k);
  const gh = Math.ceil(height / k);
  const hud = useMemo(() => hudFromInsets(safe, k), [safe, k]);

  const focused = useIsFocused();
  const effectivePaused = paused || background || !focused;
  // Snapshot the latest layout and settings whenever a fresh document boots.
  const bootScript = useMemo(() => {
    const payload = {
      id,
      width: gw,
      height: gh,
      viewW: width,
      viewH: height,
      k,
      hud,
      best: loadBest(bestKey),
      calm: motion.reduced,
      paused: effectivePaused,
      fx: arcadeFx(),
      data,
      // Read afresh on every boot (webKey), so a document reloaded after the app was away resumes the latest save.
      save: loadSave(saveKey),
    };
    return `window.__arcadeBoot ??= ${JSON.stringify(payload)};true;`;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- webKey only forces the re-read above
  }, [id, gw, gh, width, height, k, hud, bestKey, saveKey, motion.reduced, effectivePaused, data, webKey]);

  const sendCmd = useCallback((cmd: Record<string, unknown>) => {
    webRef.current?.injectJavaScript(`window.__arcadeCmd&&window.__arcadeCmd(${JSON.stringify(cmd)});true;`);
  }, []);

  // In-place resize on fold/unfold or inset change.
  const prevSizeKey = useRef(`${gw}x${gh}x${width}x${height}x${Object.values(hud).join(",")}`);
  useEffect(() => {
    const key = `${gw}x${gh}x${width}x${height}x${Object.values(hud).join(",")}`;
    if (key === prevSizeKey.current) return;
    prevSizeKey.current = key;
    sendCmd({ type: "resize", width: gw, height: gh, viewW: width, viewH: height, k, hud });
  }, [gw, gh, width, height, k, hud, sendCmd]);

  // Pause when the route pause overlay is up OR app is backgrounded.
  useEffect(() => {
    sendCmd({ type: "pause", paused: effectivePaused });
    if (effectivePaused) {
      ambience.current = undefined;
      releaseArcadeSounds();
      return;
    }
    const timer = setInterval(() => updateArcadeAmbience(ambience.current), 60);
    return () => clearInterval(timer);
  }, [effectivePaused, sendCmd]);

  // Reduced motion sync.
  useEffect(() => {
    sendCmd({ type: "calm", calm: motion.reduced });
  }, [motion.reduced, sendCmd]);

  // Live toolbar FX sync (vignette, bloom, grain, weather, performance overlay).
  useEffect(() => {
    let last = JSON.stringify(arcadeFx());
    const timer = setInterval(() => {
      const fx = arcadeFx();
      const next = JSON.stringify(fx);
      if (next !== last) {
        last = next;
        sendCmd({ type: "fx", fx });
      }
    }, 350);
    return () => clearInterval(timer);
  }, [sendCmd]);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      const active = state === "active";
      setBackground(!active);
      clearWakeTimer();
      if (!active) {
        sendCmd({ type: "pause", paused: true });
        return;
      }
      if (terminated.current) {
        terminated.current = false;
        remount();
        return;
      }
      const request = ++probe.current;
      sendCmd({ type: "wake", probe: request });
      wakeTimer.current = setTimeout(remount, 4000);
    });
    return () => {
      sub.remove();
      clearWakeTimer();
    };
  }, [clearWakeTimer, remount, sendCmd]);

  const handleTerminate = () => {
    clearWakeTimer();
    if (AppState.currentState === "active") remount();
    else terminated.current = true;
  };

  useEffect(() => () => releaseArcadeSounds(), []);

  const emitRef = useRef(onEvent);
  useEffect(() => {
    emitRef.current = onEvent;
  }, [onEvent]);

  const handleMessage = (ev: WebViewMessageEvent) => {
    let msg: WebToNativeMsg;
    try {
      msg = JSON.parse(ev.nativeEvent.data) as WebToNativeMsg;
    } catch {
      return;
    }
    if (msg.type === "ready") {
      sendCmd({ type: "resize", width: gw, height: gh, viewW: width, viewH: height, k, hud });
      sendCmd({ type: "pause", paused: effectivePaused });
      sendCmd({ type: "calm", calm: motion.reduced });
      sendCmd({ type: "fx", fx: arcadeFx() });
      if (wakeTimer.current !== undefined) sendCmd({ type: "wake", probe: probe.current });
    } else if (msg.type === "frame") {
      if (msg.probe === probe.current) clearWakeTimer();
    } else if (msg.type === "acoustics") {
      console.debug("Arcade acoustics", msg);
    } else if (msg.type === "impactEcho") {
      if (!effectivePaused && msg.audible) playArcadeImpactEcho(msg.echo);
      if (msg.debug) console.debug("Arcade impact acoustics", msg.echo);
    } else if (msg.type === "soundCues") {
      if (!effectivePaused) for (const cue of msg.list) playArcadeSound(cue.event, undefined, cue.gain, cue.pan, cue.muffle);
    } else if (msg.type === "events") {
      for (const e of msg.list) {
        emitRef.current(e);
        if (!effectivePaused) playArcadeSound(e, msg.reflection);
      }
    } else if (msg.type === "best") {
      if (Number.isFinite(msg.best) && msg.best > loadBest(bestKey)) {
        setMeta(bestKey, String(msg.best));
      }
    } else if (msg.type === "over") {
      const found = msg.over ? clearedTasks(msg.cleared ?? [], data) : [];
      setResults(found.length ? found : null);
    } else if (msg.type === "save") {
      if (saveKey) setMeta(saveKey, msg.save === null ? "" : JSON.stringify(msg.save));
    } else if (msg.type === "fxPatch") {
      saveArcadeFx(msg.patch);
    } else if (msg.type === "copy") {
      const { id } = msg;
      Clipboard.setStringAsync(msg.text).then(
        () => sendCmd({ type: "copyResult", id, ok: true }),
        () => sendCmd({ type: "copyResult", id, ok: false }),
      );
    } else if (msg.type === "ambience") {
      ambience.current = effectivePaused ? undefined : msg.ambience;
    }
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      <WebView
        key={webKey}
        ref={webRef}
        originWhitelist={["*"]}
        source={{ html: GPU_ARCADE_HTML }}
        injectedJavaScriptBeforeContentLoaded={bootScript}
        onLoadEnd={() => {
          webRef.current?.injectJavaScript(bootScript);
          // Let the game draw at 120 Hz on ProMotion; WebKit holds pages near 60 fps by default.
          void unlockWebViewFrameRate().then((r) => {
            const note = r.ok ? `frame rate: WebKit 60 fps cap lifted, panel held at ${r.panelHz ?? "?"} Hz` : `frame rate: WebKit 60 fps cap kept (${r.reason ?? "unknown"})`;
            webRef.current?.injectJavaScript(`window.cairnFrameRate=${JSON.stringify(note)};true;`);
          });
        }}
        onMessage={handleMessage}
        onContentProcessDidTerminate={handleTerminate}
        onRenderProcessGone={handleTerminate}
        style={styles.webview}
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        javaScriptEnabled
      />
      {results ? (
        <RunResultsCard
          tasks={results}
          insets={safe}
          onOpen={(cardId) => router.push({ pathname: "/card/[id]", params: { id: cardId } })}
          onDismiss={() => setResults(null)}
        />
      ) : null}
      {paused ? (
        <Pressable
          style={styles.paused}
          onPress={() => setPaused(false)}
          accessibilityRole="button"
          accessibilityLabel="Resume game"
        >
          <Text style={styles.pausedTitle}>PAUSED</Text>
          <Text style={styles.pausedHint}>Tap to resume</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: INK, overflow: "hidden" },
  webview: { flex: 1, backgroundColor: INK },
  paused: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    backgroundColor: "rgba(11,13,20,0.72)",
  },
  pausedTitle: { color: "#fff2a0", fontSize: 28, fontWeight: "800", letterSpacing: 2 },
  pausedHint: { color: "#ffffff", fontSize: 15 },
});
