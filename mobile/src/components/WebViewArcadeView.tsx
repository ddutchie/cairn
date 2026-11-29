import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, StyleSheet, Text, View } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";
import { useRouter } from "expo-router";
import { GamePauseContext } from "@/components/game-pause";
import { RunResultsCard } from "@/components/RunResultsCard";
import { getMeta, setMeta } from "@/db";
import { listClearedTasks } from "@/db/arcade-results";
import { playArcadeSound, releaseArcadeSounds, updateArcadeAmbience } from "@/games/pixel/arcade-audio";
import { hudFromInsets } from "@/games/pixel/hud";
import { useModalOpenHaptic } from "@/haptics";
import { useCornerSafeInsets } from "@/lib/use-corner-safe-insets";
import { useMotion } from "@/lib/use-motion";
import { GPU_ARCADE_HTML } from "@/webview-assets/gpu-arcade-assets";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import type { ArcadeData } from "@cairn/shared/arcade/pixel/arcade-data";
import { arcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { INK } from "@cairn/shared/arcade/pixel/painter";
import type { ClearedTask } from "@cairn/shared/arcade/pixel/results";

export type Gpu3DGameId = "little-fire" | "powder-run" | "tideglass" | "astro-miner" | "wayfinder";

const MIN_GAME_W = 160;
const TARGET_GAME_H = 320;
const MAX_BOTTOM_RESERVE = 12;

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
  data,
  onEvent,
}: {
  id: Gpu3DGameId;
  bestKey: string;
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
      {size ? <WebHost id={id} bestKey={bestKey} data={data} onEvent={onEvent} width={size.w} height={size.h} /> : null}
    </View>
  );
}

type WebToNativeMsg =
  | { type: "events"; list: string[] }
  | { type: "best"; best: number }
  | { type: "over"; over: boolean; cleared?: string[] }
  | { type: "ambience"; ambience?: AmbienceLevels };

function WebHost({
  id,
  bestKey,
  data,
  onEvent,
  width,
  height,
}: {
  id: Gpu3DGameId;
  bestKey: string;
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

  const k = Math.max(1, Math.min(Math.round(height / TARGET_GAME_H), Math.floor(width / MIN_GAME_W)));
  const gw = Math.ceil(width / k);
  const gh = Math.ceil(height / k);
  const hud = useMemo(() => hudFromInsets(safe, k), [safe, k]);

  // Build the initial boot payload once on mount; subsequent size/pause/calm/fx
  // updates flow through `window.__arcadeCmd(...)` so fold/unfold never resets a run.
  const [bootScript] = useState(() => {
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
      fx: arcadeFx(),
      data,
    };
    return `window.__arcadeBoot=${JSON.stringify(payload)};true;`;
  });

  const sendCmd = (cmd: Record<string, unknown>) => {
    webRef.current?.injectJavaScript(`window.__arcadeCmd&&window.__arcadeCmd(${JSON.stringify(cmd)});true;`);
  };

  // In-place resize on fold/unfold or inset change.
  const prevSizeKey = useRef(`${gw}x${gh}x${width}x${height}x${Object.values(hud).join(",")}`);
  useEffect(() => {
    const key = `${gw}x${gh}x${width}x${height}x${Object.values(hud).join(",")}`;
    if (key === prevSizeKey.current) return;
    prevSizeKey.current = key;
    sendCmd({ type: "resize", width: gw, height: gh, viewW: width, viewH: height, k, hud });
  }, [gw, gh, width, height, k, hud]);

  // Pause when the route pause overlay is up OR app is backgrounded.
  const effectivePaused = paused || background;
  useEffect(() => {
    sendCmd({ type: "pause", paused: effectivePaused });
    if (effectivePaused) updateArcadeAmbience(undefined);
  }, [effectivePaused]);

  // Reduced motion sync.
  useEffect(() => {
    sendCmd({ type: "calm", calm: motion.reduced });
  }, [motion.reduced]);

  // Live toolbar FX sync (vignette, bloom, grain, weather, showFps).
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
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => setBackground(s !== "active"));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    return () => {
      updateArcadeAmbience(undefined);
      releaseArcadeSounds();
    };
  }, []);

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
    if (msg.type === "events") {
      for (const e of msg.list) {
        emitRef.current(e);
        playArcadeSound(e);
      }
    } else if (msg.type === "best") {
      if (Number.isFinite(msg.best) && msg.best > loadBest(bestKey)) {
        setMeta(bestKey, String(msg.best));
      }
    } else if (msg.type === "over") {
      let found: ClearedTask[] = [];
      try {
        if (msg.over && msg.cleared?.length) found = listClearedTasks(msg.cleared);
      } catch {
        // No database to match against: the game's own end screen is enough.
      }
      setResults(found.length ? found : null);
    } else if (msg.type === "ambience") {
      updateArcadeAmbience(effectivePaused ? undefined : msg.ambience);
    }
  };

  return (
    <View style={StyleSheet.absoluteFill}>
      <WebView
        ref={webRef}
        originWhitelist={["*"]}
        source={{ html: GPU_ARCADE_HTML }}
        injectedJavaScriptBeforeContentLoaded={bootScript}
        onMessage={handleMessage}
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
