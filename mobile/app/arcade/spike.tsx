import { useMemo, useState } from "react";
import { View } from "react-native";
import { WebView } from "react-native-webview";
import { PixelGameRoute } from "@/components/PixelGameRoute";
import { GPU_SPIKE_HTML } from "@/webview-assets/gpu-spike-assets";

/**
 * GPU spike, on-device edition (spike-only screen, not a user feature).
 * Lives under the arcade routes so it presents exactly like the games
 * (transparentModal over full screen, Duo fold-safe). Renders the static
 * camp through in-shader lighting on the Duo's GPU via WKWebView, with a
 * live frame-time readout. Reached from Settings → Data while the spike is
 * active; remove with the spike.
 *
 * Fold handling follows the games: the framebuffer size is driven by the
 * container's onLayout size (PixelGameView does exactly this), NOT the
 * window — the modal chrome can make those differ, which squashes the
 * picture. The WebView remounts on size change (a fresh GL context costs
 * milliseconds); the page still converges on its own if an event is missed.
 */
export default function GpuSpikeScreen() {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const sizeKey = size ? `${Math.round(size.w)}x${Math.round(size.h)}` : "none";
  const inject = useMemo(
    () => `window.__spikeViewport={w:${Math.round(size?.w ?? 0)},h:${Math.round(size?.h ?? 0)}};true;`,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sizeKey],
  );
  return (
    <PixelGameRoute pausable={false}>
      <View
        style={{ flex: 1 }}
        onLayout={(e) => {
          const { width, height } = e.nativeEvent.layout;
          setSize((prev) => (prev && prev.w === width && prev.h === height ? prev : { w: width, h: height }));
        }}
      >
        {size ? (
          <WebView
            key={sizeKey}
            originWhitelist={["*"]}
            source={{ html: GPU_SPIKE_HTML }}
            injectedJavaScriptBeforeContentLoaded={inject}
            style={{ flex: 1, backgroundColor: "#10162c" }}
            scrollEnabled={false}
            javaScriptEnabled
          />
        ) : null}
      </View>
    </PixelGameRoute>
  );
}
