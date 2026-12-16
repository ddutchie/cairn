import { useMemo, useState, type ReactNode } from "react";
import { PixelRatio, useWindowDimensions } from "react-native";
import { getMeta, setMeta } from "@/db";
import { GamePauseContext } from "@/components/game-pause";
import { GameSettingsSheet } from "@/components/GameSettingsSheet";
import { Stack, useRouter } from "expo-router";
import { ICON_PAUSE, ICON_PLAY, ICON_POWER, ICON_SETTINGS, ICON_SOUND_OFF, ICON_SOUND_ON } from "@/components/toolbar-icons";
import { isArcadeMuted, setArcadeMuted } from "@/games/pixel/arcade-audio";
import { loadArcadeFx } from "@/games/pixel/arcade-fx";

const TRACKING_KEY = "arcade_head_tracking";

/**
 * Chrome for a hidden pixel game's full-screen route: Quit is a real toolbar
 * item, so it floats top-right over the game on a phone and sits in the side
 * rail on the iPhone Duo. Opened from the EmptyState secret menu. It is a power
 * glyph rather than an X, because an X reads as "close the settings panel" and
 * players were quitting the game when they meant to dismiss the panel.
 *
 * Settings open an in-app panel (`GameSettingsSheet`) rather than a native
 * toolbar menu, because a `UIMenu` closes on every tap, which made toggling a
 * few effects a repeated trip through Graphics → Effects.
 */
export function PixelGameRoute({ children, pausable = true, gameId }: { children: ReactNode; pausable?: boolean; gameId?: string }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [headTracking, setHeadTracking] = useState(() => getMeta(TRACKING_KEY) === "1");
  const [muted, setMuted] = useState(isArcadeMuted);
  const toggleSound = () => {
    setArcadeMuted(!muted);
    setMuted(!muted);
  };
  // Visual effects for the 3D games; the renderers read the shared setting each frame.
  // Subscribed: the sheet and the in-game performance overlay can change these too.
  useState(loadArcadeFx);
  const { width: winW, height: winH } = useWindowDimensions();
  const dpr = PixelRatio.get() || 1;
  // Match NativeGameView.swift's game-pixel scale (`max(1, min(round(h/320), floor(w/160)))`) × DPR.
  const gameScale = Math.max(1, Math.min(Math.round(winH / 320), Math.floor(winW / 160)));
  const screenScale = Math.max(1, Math.round(gameScale * dpr));
  const pause = useMemo(() => ({ paused, setPaused, muted, headTracking }), [paused, muted, headTracking]);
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
        {pausable ? (
          <Stack.Toolbar.Button icon={ICON_SETTINGS} accessibilityLabel="Game settings" onPress={() => setSettingsOpen(true)}>
            Settings
          </Stack.Toolbar.Button>
        ) : null}
        <Stack.Toolbar.Button icon={ICON_POWER} accessibilityLabel="Quit game" onPress={() => router.back()}>
          Quit
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <GamePauseContext.Provider value={pause}>{children}</GamePauseContext.Provider>
      {pausable ? (
        <GameSettingsSheet
          visible={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          gameId={gameId}
          screenScale={screenScale}
          headTracking={headTracking}
          onHeadTracking={(on) => {
            setMeta(TRACKING_KEY, on ? "1" : "0");
            setHeadTracking(on);
          }}
        />
      ) : null}
    </>
  );
}
