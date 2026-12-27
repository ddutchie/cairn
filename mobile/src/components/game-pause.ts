import { createContext } from "react";

/** The route's Pause button and the game host share this. */
export const GamePauseContext = createContext<{ paused: boolean; setPaused: (p: boolean) => void }>({
  paused: false,
  setPaused: () => {},
});
