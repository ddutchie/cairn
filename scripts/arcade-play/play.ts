/** Harness entry: a game when `?g=` names one, the GPU spike, or the home page. */
import { showHome } from "./home";

const q = new URLSearchParams(location.search).get("g");
if (q === "gpu-spike") void import("./gpu-spike");
else if (q === "gpu-port") void import("./gpu-port");
else if (q) void import("./run-game");
else showHome();
