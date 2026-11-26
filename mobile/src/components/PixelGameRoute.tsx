import { useMemo, useState, type ReactNode } from "react";
import { GamePauseContext } from "@/components/game-pause";
import { Stack, useRouter } from "expo-router";
import { ICON_CLOSE, ICON_PAUSE, ICON_PLAY } from "@/components/toolbar-icons";

/**
 * Chrome for a hidden pixel game's full-screen route: Close is a real toolbar
 * item, so it floats top-right over the game on a phone and sits in the side
 * rail on the iPhone Duo. Opened from the EmptyState secret menu.
 */
export function PixelGameRoute({ children, pausable = true }: { children: ReactNode; pausable?: boolean }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const pause = useMemo(() => ({ paused, setPaused }), [paused]);
  return (
    <>
      <Stack.Toolbar placement="right">
        {pausable ? (
          <Stack.Toolbar.Button icon={paused ? ICON_PLAY : ICON_PAUSE} accessibilityLabel={paused ? "Resume game" : "Pause game"} onPress={() => setPaused((p) => !p)}>
            {paused ? "Resume" : "Pause"}
          </Stack.Toolbar.Button>
        ) : null}
        <Stack.Toolbar.Button icon={ICON_CLOSE} accessibilityLabel="Close game" onPress={() => router.back()}>
          Close
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <GamePauseContext.Provider value={pause}>{children}</GamePauseContext.Provider>
    </>
  );
}
