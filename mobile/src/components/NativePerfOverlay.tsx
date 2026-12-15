import { useState, useSyncExternalStore } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { arcadeFx, subscribeArcadeFx, type Debug3dView } from "@cairn/shared/arcade/pixel/fx-settings";
import { arcadeCap60, saveArcadeFx, subscribeArcadeCap60 } from "@/games/pixel/arcade-fx";
import type { NativeArcadePerfStats } from "@modules/native-arcade";

const METAL_PASSES: readonly [Debug3dView, string][] = [
  ["off", "Final"],
  ["albedo", "Albedo"],
  ["normal", "Normals"],
  ["scene", "Lit"],
  ["ao", "AO"],
  ["gi", "GI"],
  ["ssr", "Reflect"],
  ["shadow", "Shadow"],
  ["rays", "Rays"],
  ["specocc", "SpecOcc"],
  ["probes", "Probes"],
];

const THERMAL_LABELS = ["Nominal", "Fair", "Serious", "Critical"] as const;

function fpsColor(fps: number): string {
  if (fps >= 55) return "#7ef29a";
  if (fps >= 40) return "#ffd866";
  return "#ff6b6b";
}

function thermalColor(state: number): string {
  if (state <= 0) return "#7ef29a";
  if (state === 1) return "#ffd866";
  return "#ff6b6b";
}

/**
 * Compact React Native performance overlay for the native Metal arcade renderer.
 * Mirrors the WebGL overlay: a left-edge FPS tab halfway down that opens a panel
 * with GPU/JS/upload p95 timings, quality + thermal state, pass cycling, and copy.
 */
export function NativePerfOverlay({
  gameId,
  stats,
  history,
}: {
  gameId: string;
  stats: NativeArcadePerfStats | null;
  history: readonly number[];
}) {
  const fx = useSyncExternalStore(subscribeArcadeFx, arcadeFx, arcadeFx);
  const cap60 = useSyncExternalStore(subscribeArcadeCap60, arcadeCap60, arcadeCap60);
  const [copied, setCopied] = useState(false);

  if (!fx.perfOverlay) return null;

  const open = fx.perfOpen;
  const fps = stats ? Math.round(stats.fps) : 0;
  const passIdx = Math.max(0, METAL_PASSES.findIndex(([v]) => v === fx.debug3d));
  const passLabel = METAL_PASSES[passIdx][1];

  const cyclePass = () => {
    const [next] = METAL_PASSES[(passIdx + 1) % METAL_PASSES.length];
    saveArcadeFx({ debug3d: next });
  };

  const handleCopy = () => {
    if (!stats?.report) return;
    void Clipboard.setStringAsync(`${gameId} (${stats.width}x${stats.height}, Metal)\n${stats.report}`).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    });
  };

  const maxGpu = Math.max(16.6, ...history);

  const resText = stats
    ? stats.renderW && stats.outW && (stats.renderW !== stats.outW || stats.renderH !== stats.outH)
      ? `${stats.renderW}×${stats.renderH}→${stats.outW}×${stats.outH}`
      : `${stats.renderW ?? stats.width}×${stats.renderH ?? stats.height}`
    : "—";

  return (
    <View style={styles.anchor} pointerEvents="box-none">
      {open ? (
        <View style={styles.panel}>
          <View style={styles.headerRow}>
            <Text style={styles.title}>{stats?.rt ? "METAL · RT" : "METAL"}</Text>
            <Text style={styles.meta}>{resText}</Text>
          </View>

          <View style={styles.metricsRow}>
            <View style={styles.metric}>
              <Text style={styles.metricLabel}>GPU p95</Text>
              <Text style={styles.metricVal}>{stats ? `${stats.gpuMs.toFixed(1)} ms` : "—"}</Text>
              {stats?.genMs ? <Text style={styles.tabSplit}>{`+ gen ${stats.genMs.toFixed(1)} ms`}</Text> : null}
            </View>
            <View style={styles.metric}>
              <Text style={styles.metricLabel}>JS p95</Text>
              <Text style={styles.metricVal}>{stats ? `${stats.jsMs.toFixed(1)} ms` : "—"}</Text>
            </View>
            <View style={styles.metric}>
              <Text style={styles.metricLabel}>Up</Text>
              <Text style={styles.metricVal}>{stats ? `${stats.uploadMs.toFixed(1)}` : "—"}</Text>
            </View>
          </View>

          {history.length > 0 ? (
            <View style={styles.sparkline}>
              {history.map((ms, i) => {
                const h = Math.max(2, Math.round((ms / maxGpu) * 20));
                const greenMax = cap60 ? 12.5 : 8.3;
                const yellowMax = cap60 ? 16.0 : 14.0;
                const bg = ms <= greenMax ? "#7ef29a" : ms <= yellowMax ? "#ffd866" : "#ff6b6b";
                return <View key={i} style={[styles.bar, { height: h, backgroundColor: bg }]} />;
              })}
            </View>
          ) : null}

          <View style={styles.statusRow}>
            <Text style={styles.meta}>
              Q: <Text style={styles.value}>{stats?.quality ?? fx.quality}</Text>
            </Text>
            <Text style={styles.meta}>
              Therm:{" "}
              <Text style={{ color: thermalColor(stats?.thermal ?? 0), fontWeight: "700" }}>
                {THERMAL_LABELS[Math.min(3, Math.max(0, stats?.thermal ?? 0))]}
              </Text>
            </Text>
          </View>

          <View style={styles.actionsRow}>
            <Pressable style={styles.btn} onPress={cyclePass} accessibilityRole="button" accessibilityLabel="Cycle Metal render pass">
              <Text style={styles.btnText}>Pass: {passLabel}</Text>
            </Pressable>
            <Pressable style={styles.btn} onPress={handleCopy} accessibilityRole="button" accessibilityLabel="Copy Metal performance report">
              <Text style={styles.btnText}>{copied ? "Copied" : "Copy"}</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      <Pressable
        style={styles.tab}
        onPress={() => saveArcadeFx({ perfOpen: !open })}
        accessibilityRole="button"
        accessibilityLabel={open ? "Hide performance panel" : "Show performance panel"}
      >
        <Text style={styles.tabTag}>MTL</Text>
        <Text style={[styles.tabFps, { color: stats ? fpsColor(fps) : "#a8b4c8" }]}>{stats ? fps : "—"}</Text>
        {stats?.genFps ? (
          <Text style={styles.tabSplit}>{`${Math.round(stats.realFps ?? 0)}+${Math.round(stats.genFps)}`}</Text>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  anchor: {
    position: "absolute",
    left: 0,
    top: "45%",
    flexDirection: "row",
    alignItems: "center",
  },
  panel: {
    width: 196,
    backgroundColor: "rgba(11, 14, 24, 0.86)",
    borderTopRightRadius: 8,
    borderBottomRightRadius: 8,
    borderWidth: 1,
    borderLeftWidth: 0,
    borderColor: "rgba(255, 255, 255, 0.14)",
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  title: { color: "#fff2a0", fontSize: 11, fontWeight: "800", letterSpacing: 0.6 },
  meta: { color: "#9aa8c2", fontSize: 10, fontVariant: ["tabular-nums"] },
  value: { color: "#eef4ff", fontWeight: "700" },
  metricsRow: { flexDirection: "row", justifyContent: "space-between", gap: 6 },
  metric: { flex: 1 },
  metricLabel: { color: "#8292b0", fontSize: 9 },
  metricVal: { color: "#eef4ff", fontSize: 11, fontWeight: "700", fontVariant: ["tabular-nums"] },
  sparkline: {
    height: 22,
    flexDirection: "row",
    alignItems: "flex-end",
    gap: 2,
    paddingTop: 2,
  },
  bar: { flex: 1, borderRadius: 1, minWidth: 2 },
  statusRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  actionsRow: { flexDirection: "row", gap: 6, marginTop: 2 },
  btn: {
    flex: 1,
    minHeight: 30,
    borderRadius: 6,
    backgroundColor: "rgba(255, 255, 255, 0.1)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  btnText: { color: "#eef4ff", fontSize: 10, fontWeight: "700" },
  tab: {
    backgroundColor: "rgba(11, 14, 24, 0.86)",
    borderTopRightRadius: 8,
    borderBottomRightRadius: 8,
    borderWidth: 1,
    borderLeftWidth: 0,
    borderColor: "rgba(255, 255, 255, 0.16)",
    paddingHorizontal: 7,
    paddingVertical: 8,
    alignItems: "center",
    minWidth: 34,
    minHeight: 44,
    justifyContent: "center",
  },
  tabTag: { color: "#9aa8c2", fontSize: 8, fontWeight: "800", letterSpacing: 0.5 },
  tabFps: { fontSize: 13, fontWeight: "800", fontVariant: ["tabular-nums"] },
  tabSplit: { fontSize: 8, fontWeight: "700", color: "#a8b4c8", fontVariant: ["tabular-nums"] },
});
