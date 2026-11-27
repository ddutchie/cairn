import { useMemo } from "react";
import { StyleSheet } from "react-native";
import { Stack } from "expo-router";
import { WebView } from "react-native-webview";
import { GPU_SPIKE_HTML } from "@/webview-assets/gpu-spike-assets";
import { ModalSafeView } from "@/components/ModalSafeView";
import { useTheme, type Theme } from "@/theme";

/**
 * GPU spike, on-device edition (spike-only screen, not a user feature).
 * Renders the same static camp through the same in-shader lighting as the
 * harness `?g=gpu-spike` third panel, on the Duo's GPU via WKWebView, with
 * a live frame-time readout. Reached from Settings → Data while the spike
 * is active; remove with the spike.
 */
export default function GpuSpikeScreen() {
  const t = useTheme();
  const styles = useMemo(() => makeStyles(t), [t]);
  return (
    <ModalSafeView backgroundColor={t.surface}>
      <Stack.Screen options={{ title: "GPU spike" }} />
      <WebView
        originWhitelist={["*"]}
        source={{ html: GPU_SPIKE_HTML }}
        style={styles.web}
        scrollEnabled={false}
        javaScriptEnabled
      />
    </ModalSafeView>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    web: { flex: 1, backgroundColor: t.surface },
  });
}
