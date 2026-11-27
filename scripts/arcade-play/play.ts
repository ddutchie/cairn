/** Harness entry: a game when `?g=` names one, `gpu-port`, or the home page. */
import { showHome } from "./home";

const q = new URLSearchParams(location.search).get("g");
if (q === "gpu-port") void import("./gpu-port");
else if (q) void import("./run-game");
else showHome();
