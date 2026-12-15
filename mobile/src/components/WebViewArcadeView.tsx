import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView } from "react-native-webview";
import * as Clipboard from "expo-clipboard";
import { useIsFocused, useRouter } from "expo-router";
import { useNativeAudio } from "@/games/pixel/native-audio";
import { GamePauseContext } from "@/components/game-pause";
import { NativePerfOverlay } from "@/components/NativePerfOverlay";
import { RunResultsCard } from "@/components/RunResultsCard";
import { getMeta, setMeta } from "@/db";
import { isArcadeMuted, playArcadeImpactEcho, playArcadeSound, releaseArcadeSounds, updateArcadeAmbience } from "@/games/pixel/arcade-audio";
import { isMusicStinger, SUPERSEDED_BY_STINGER } from "@cairn/shared/arcade/little-fire/systems/music";
import { playArcadeStinger, releaseArcadeMusic, setArcadeMusic, stepArcadeMusic } from "@/games/pixel/arcade-music";
import { hudFromInsets } from "@/games/pixel/hud";
import { haptics, useModalOpenHaptic } from "@/haptics";
import { cornerClearance } from "@/lib/screen-corners";
import { useCornerSafeInsets } from "@/lib/use-corner-safe-insets";
import { useMotion } from "@/lib/use-motion";
import type { ArcadeBootPayload, GameToHostMsg, Gpu3DGameId, HostToGameMsg } from "@cairn/shared/arcade/bridge";
import { GPU_ARCADE_HTML } from "@/webview-assets/gpu-arcade-assets";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import type { ArcadeData } from "@cairn/shared/arcade/pixel/arcade-data";
import { arcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { arcadeCap60, arcadeRenderer, saveArcadeFx, subscribeArcadeCap60, subscribeArcadeRenderer } from "@/games/pixel/arcade-fx";
import { INK } from "@cairn/shared/arcade/pixel/painter";
import { clearedTasks, type ClearedTask } from "@cairn/shared/arcade/pixel/results";
import { NATIVE_ARCADE_GAMES, NativeArcadeView, nativeArcadeCapabilities, type NativeArcadePerfStats, type NativeArcadeViewRef } from "@modules/native-arcade";

export type { Gpu3DGameId };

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
  const { paused, setPaused, muted, headTracking } = useContext(GamePauseContext);
  const [background, setBackground] = useState(AppState.currentState !== "active");
  const [results, setResults] = useState<ClearedTask[] | null>(null);
  const webRef = useRef<WebView>(null);
  const nativeRef = useRef<NativeArcadeViewRef>(null);
  const renderer = useSyncExternalStore(subscribeArcadeRenderer, arcadeRenderer, arcadeRenderer);
  const cap60 = useSyncExternalStore(subscribeArcadeCap60, arcadeCap60, arcadeCap60);
  const [nativeFailed, setNativeFailed] = useState(false);
  const [nativePerf, setNativePerf] = useState<NativeArcadePerfStats | null>(null);
  const [gpuHistory, setGpuHistory] = useState<number[]>([]);
  const useNative =
    renderer === "metal" &&
    !nativeFailed &&
    NativeArcadeView !== null &&
    NATIVE_ARCADE_GAMES.has(id) &&
    nativeArcadeCapabilities().metal;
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
    releaseArcadeMusic();
    setResults(null);
    setWebKey((key) => key + 1);
  }, [clearWakeTimer]);

  const k = Math.max(1, Math.min(Math.round(height / TARGET_GAME_H), Math.floor(width / MIN_GAME_W)));
  const gw = Math.ceil(width / k);
  const gh = Math.ceil(height / k);
  // Bottom-right action buttons fit comfortably under the Duo side rail: only clear the rounded corner.
  const hud = useMemo(
    () => hudFromInsets({ ...safe, bottomRight: Math.ceil(cornerClearance(safe.bottom)) }, k),
    [safe, k],
  );

  const focused = useIsFocused();
  const effectivePaused = paused || background || !focused;
  const { active: nativeAudio, play: playNative } = useNativeAudio(
    id === "little-fire" && !effectivePaused && !muted, headTracking, `${id}-${useNative}-${webKey}`,
  );
  // Snapshot the latest layout and settings whenever a fresh runtime boots (remount or renderer switch).
  const bootJson = useMemo(() => {
    const payload: ArcadeBootPayload = {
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
      // Read afresh on every boot (webKey / useNative), so switching renderer or reloading resumes the latest save.
      save: loadSave(saveKey),
    };
    return JSON.stringify(payload);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- webKey and useNative force a fresh save/best read on boot
  }, [id, gw, gh, width, height, k, hud, bestKey, saveKey, motion.reduced, effectivePaused, data, webKey, useNative]);

  const bootScript = useMemo(() => `window.__arcadeBoot ??= ${bootJson};true;`, [bootJson]);

  const sendCmd = useCallback((cmd: HostToGameMsg) => {
    if (useNative) {
      void nativeRef.current?.command(JSON.stringify(cmd));
      return;
    }
    webRef.current?.injectJavaScript(`window.__arcadeCmd&&window.__arcadeCmd(${JSON.stringify(cmd)});true;`);
  }, [useNative]);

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
      releaseArcadeMusic();
      return;
    }
    const timer = setInterval(() => {
      if (nativeAudio.current) return;
      updateArcadeAmbience(ambience.current);
      stepArcadeMusic(isArcadeMuted());
    }, 60);
    return () => clearInterval(timer);
  }, [effectivePaused, sendCmd, nativeAudio]);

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
      if (useNative) return;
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
  }, [clearWakeTimer, remount, sendCmd, useNative]);

  const handleTerminate = () => {
    clearWakeTimer();
    if (AppState.currentState === "active") remount();
    else terminated.current = true;
  };

  useEffect(() => () => { releaseArcadeSounds(); releaseArcadeMusic(); }, []);

  const pendingPulse = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelPulse = useCallback(() => {
    clearTimeout(pendingPulse.current);
    pendingPulse.current = undefined;
  }, []);
  useEffect(() => cancelPulse, [cancelPulse, effectivePaused, id]);

  const emitRef = useRef(onEvent);
  useEffect(() => {
    emitRef.current = onEvent;
  }, [onEvent]);

  const handleRawMessage = (raw: string) => {
    let msg: GameToHostMsg;
    try {
      msg = JSON.parse(raw) as GameToHostMsg;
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
      if (!effectivePaused && msg.audible && !playNative(msg)) playArcadeImpactEcho(msg.echo);
      if (msg.debug) console.debug("Arcade impact acoustics", msg.echo);
    } else if (msg.type === "soundCues") {
      if (!effectivePaused && !playNative(msg)) for (const cue of msg.list) playArcadeSound(cue.event, undefined, cue.gain, cue.pan, cue.muffle, arcadeFx().audioStyle);
    } else if (msg.type === "feedback") {
      cancelPulse();
      if (id !== "little-fire" || effectivePaused || !arcadeFx().vibration) return;
      for (const { style, delayMs } of msg.pulses) {
        if (!Object.hasOwn(haptics, style)) continue;
        if (!delayMs) haptics[style]();
        else pendingPulse.current = setTimeout(() => {
          if (arcadeFx().vibration && AppState.currentState === "active") haptics[style]();
        }, delayMs);
      }
    } else if (msg.type === "events") {
      if (!effectivePaused && playNative(msg)) return;
      // A stinger carries the moment: the short cue it replaces stays quiet.
      const stung = !effectivePaused && !isArcadeMuted() && msg.list.some(e => isMusicStinger(e) && playArcadeStinger(e));
      for (const e of msg.list) {
        if (id !== "little-fire") emitRef.current(e);
        if (!effectivePaused && !(stung && SUPERSEDED_BY_STINGER.has(e))) playArcadeSound(e, msg.reflection, 1, 0, 0, arcadeFx().audioStyle);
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
      if (msg.patch.vibration === false) cancelPulse();
      saveArcadeFx(msg.patch);
    } else if (msg.type === "copy") {
      const { id } = msg;
      Clipboard.setStringAsync(msg.text).then(
        () => sendCmd({ type: "copyResult", id, ok: true }),
        () => sendCmd({ type: "copyResult", id, ok: false }),
      );
    } else if (msg.type === "ambience") {
      // Keep the Expo bed current even while the native graph is playing, so a
      // fallback resumes the right loop instead of a stale one.
      ambience.current = effectivePaused ? undefined : msg.ambience;
      if (!effectivePaused && playNative(msg)) return;
    } else if (msg.type === "music") {
      // setArcadeMusic only retargets the fades; the stepper stays paused while
      // native audio owns playback, so this is a safe shadow update.
      setArcadeMusic(effectivePaused ? undefined : msg.music);
      if (!effectivePaused && playNative(msg)) return;
    }
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      {useNative && NativeArcadeView ? (
        <NativeArcadeView
          key={`native-${webKey}`}
          ref={nativeRef}
          boot={bootJson}
          running={!effectivePaused}
          cap60={cap60}
          onMessage={(ev) => handleRawMessage(ev.nativeEvent.data)}
          onReport={(ev) => console.debug("NativeArcade", ev.nativeEvent.message)}
          onPerf={(ev) => {
            const stats = ev.nativeEvent;
            setNativePerf(stats);
            setGpuHistory((prev) => (prev.length >= 24 ? [...prev.slice(1), stats.gpuMs] : [...prev, stats.gpuMs]));
          }}
          onError={(ev) => {
            console.warn("NativeArcade failed, falling back to WebGL:", ev.nativeEvent.message);
            setNativeFailed(true);
          }}
          style={styles.webview}
        />
      ) : (
        <WebView
          key={`web-${webKey}`}
          ref={webRef}
          originWhitelist={["*"]}
          source={{ html: GPU_ARCADE_HTML }}
          injectedJavaScriptBeforeContentLoaded={bootScript}
          onLoadEnd={() => webRef.current?.injectJavaScript(bootScript)}
          onMessage={(ev) => handleRawMessage(ev.nativeEvent.data)}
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
      )}
      {useNative ? <NativePerfOverlay gameId={id} stats={nativePerf} history={gpuHistory} /> : null}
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
