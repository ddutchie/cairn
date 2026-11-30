/** Harness entry: a game when `?g=` names one, `gpu-port`, the model viewer, the cave explorer, or the home page. */
import { showHome } from "./home";

const q = new URLSearchParams(location.search).get("g");
if (q === "gpu-port") void import("./gpu-port");
else if (q === "models") void import("./model-viewer");
else if (q === "caves") void import("./cave-explorer");
else if (q) void import("./run-game");
else showHome();
