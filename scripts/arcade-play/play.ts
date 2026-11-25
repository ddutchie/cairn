/** Harness entry: a game when `?g=` names one, otherwise the home page. */
import { showHome } from "./home";

if (new URLSearchParams(location.search).get("g")) void import("./run-game");
else showHome();
