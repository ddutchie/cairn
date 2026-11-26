import { useMemo, useState, type ReactNode } from "react";
import { GamePauseContext } from "@/components/game-pause";
import { Stack, useRouter } from "expo-router";
import { ICON_CLOSE, ICON_PAUSE, ICON_PLAY, ICON_SOUND_OFF, ICON_SOUND_ON } from "@/components/toolbar-icons";
import { isArcadeMuted, setArcadeMuted } from "@/games/pixel/arcade-audio";

/**
 * Chrome for a hidden pixel game's full-screen route: Close is a real toolbar
 * item, so it floats top-right over the game on a phone and sits in the side
 * rail on the iPhone Duo. Opened from the EmptyState secret menu.
 */
export function PixelGameRoute({ children, pausable = true }: { children: ReactNode; pausable?: boolean }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [muted, setMuted] = useState(isArcadeMuted);
  const toggleSound = () => {
    setArcadeMuted(!muted);
    setMuted(!muted);
  };
  const pause = useMemo(() => ({ paused, setPaused }), [paused]);
  return (
    <>
      <Stack.Toolbar placement="right">
        {pausable ? (
          <Stack.Toolbar.Button icon={paused ? ICON_PLAY : ICON_PAUSE} accessibilityLabel={paused ? "Resume game" : "Pause game"} onPress={() => setPaused((p) => !p)}>
            {paused ? "Resume" : "Pause"}
          </Stack.Toolbar.Button>
        ) : null}
        {pausable ? (
          <Stack.Toolbar.Button icon={muted ? ICON_SOUND_OFF : ICON_SOUND_ON} accessibilityLabel={muted ? "Turn sound on" : "Mute sound"} onPress={toggleSound}>
            {muted ? "Sound off" : "Sound on"}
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
