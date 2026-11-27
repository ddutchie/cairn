/** Harness entry: a game when `?g=` names one, the GPU spike, or the home page. */
import { showHome } from "./home";

const spike = new URLSearchParams(location.search).get("g") === "gpu-spike";
if (spike) void import("./gpu-spike");
else if (new URLSearchParams(location.search).get("g")) void import("./run-game");
else showHome();
