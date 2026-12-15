import { createContext } from "react";

/** The route's Pause button and the game host share this. */
export const GamePauseContext = createContext<{ muted: boolean; headTracking: boolean; paused: boolean; setPaused: (p: boolean) => void }>({
  muted: false,
  headTracking: false,
  paused: false,
  setPaused: () => {},
});
