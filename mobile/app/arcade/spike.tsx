import { WebView } from "react-native-webview";
import { PixelGameRoute } from "@/components/PixelGameRoute";
import { GPU_SPIKE_HTML } from "@/webview-assets/gpu-spike-assets";

/**
 * GPU spike, on-device edition (spike-only screen, not a user feature).
 * Lives under the arcade routes so it presents exactly like the games
 * (transparentModal over full screen — Duo fold-safe). Renders the static
 * camp through in-shader lighting on the Duo's GPU via WKWebView, with a
 * live frame-time readout. Reached from Settings → Data while the spike is
 * active; remove with the spike.
 */
export default function GpuSpikeScreen() {
  return (
    <PixelGameRoute pausable={false}>
      <WebView
        originWhitelist={["*"]}
        source={{ html: GPU_SPIKE_HTML }}
        style={{ flex: 1, backgroundColor: "#10162c" }}
        scrollEnabled={false}
        javaScriptEnabled
      />
    </PixelGameRoute>
  );
}
