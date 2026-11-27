import { useMemo } from "react";
import { useWindowDimensions } from "react-native";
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
 * native container size (`useWindowDimensions`, like PixelGameView's
 * onLayout), not by guessing inside the page. The WebView remounts on size
 * change (a fresh GL context costs milliseconds); the page still converges
 * on its own if an event is missed.
 */
export default function GpuSpikeScreen() {
  const { width, height } = useWindowDimensions();
  const sizeKey = `${Math.round(width)}x${Math.round(height)}`;
  const inject = useMemo(
    () => `window.__spikeViewport={w:${Math.round(width)},h:${Math.round(height)}};true;`,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sizeKey],
  );
  return (
    <PixelGameRoute pausable={false}>
      <WebView
        key={sizeKey}
        originWhitelist={["*"]}
        source={{ html: GPU_SPIKE_HTML }}
        injectedJavaScriptBeforeContentLoaded={inject}
        style={{ flex: 1, backgroundColor: "#10162c" }}
        scrollEnabled={false}
        javaScriptEnabled
      />
    </PixelGameRoute>
  );
}
