import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { PixelRatio, useWindowDimensions } from "react-native";
import { getMeta, setMeta } from "@/db";
import { GamePauseContext } from "@/components/game-pause";
import { Stack, useRouter } from "expo-router";
import { ICON_APPEARANCE, ICON_CLOSE, ICON_DEBUG, ICON_LAYERS, ICON_PAUSE, ICON_PLAY, ICON_SOUND_OFF, ICON_SOUND_ON } from "@/components/toolbar-icons";
import { isArcadeMuted, setArcadeMuted } from "@/games/pixel/arcade-audio";
import { arcadeCap60, arcadeRenderer, loadArcadeFx, saveArcadeCap60, saveArcadeFx, saveArcadeRenderer, subscribeArcadeCap60, subscribeArcadeRenderer, type ArcadeRenderer } from "@/games/pixel/arcade-fx";
import { NATIVE_ARCADE_GAMES, nativeArcadeCapabilities } from "@modules/native-arcade";
import { AUDIO_STYLES, AUDIO_STYLE_LABELS, activeResolutionMode, arcadeFx, DEBUG3D_GROUPS, METAL_ONLY_DEBUG3D, resolutionModes, subscribeArcadeFx, toggleTaaPatch, VOLUME_LEVELS, type ArcadeFx, type DebugOverlayKey, type Debug3dGroup, type QualityTier, type VignetteLevel } from "@cairn/shared/arcade/pixel/fx-settings";

const TRACKING_KEY = "arcade_head_tracking";
const VIGNETTE: [VignetteLevel, string][] = [["off", "Off"], ["soft", "Soft"], ["strong", "Strong"]];
const QUALITY: [QualityTier, string][] = [["low", "Low"], ["balanced", "Balanced"], ["high", "High"]];
const RENDERERS: [ArcadeRenderer, string][] = [["metal", "Metal"], ["webgl", "WebGL"]];
const METAL_DEBUG3D_GROUPS: readonly Debug3dGroup[] = [
  { title: "Output", views: [["off", "Final"]] },
  { title: "Surfaces", views: [["albedo", "Albedo"], ["normal", "Normals"], ["scene", "Lit scene"]] },
  { title: "Ray tracing", views: [["ao", "AO"], ["gi", "GI"], ["ssr", "Reflections"], ["shadow", "Shadows"], ["rays", "God rays"], ...METAL_ONLY_DEBUG3D] },
];
/** The Debug menu's overlay switches, in menu order. */
const DEBUG_OVERLAYS: [DebugOverlayKey, string][] = [
  ["colliders", "Colliders"], ["debugPaths", "Paths"], ["debugAi", "Foe AI"], ["debugSounds", "Sound cues"],
  ["debugLights", "Light budget"], ["debugChunks", "Cave chunks"], ["hearingMap", "Hearing map"],
];

/**
 * Chrome for a hidden pixel game's full-screen route: Close is a real toolbar
 * item, so it floats top-right over the game on a phone and sits in the side
 * rail on the iPhone Duo. Opened from the EmptyState secret menu.
 */
export function PixelGameRoute({ children, pausable = true, gameId }: { children: ReactNode; pausable?: boolean; gameId?: string }) {
  const router = useRouter();
  const [paused, setPaused] = useState(false);
  const [headTracking, setHeadTracking] = useState(() => getMeta(TRACKING_KEY) === "1");
  const [muted, setMuted] = useState(isArcadeMuted);
  const toggleSound = () => {
    setArcadeMuted(!muted);
    setMuted(!muted);
  };
  // Visual effects for the 3D games; the renderers read the shared setting each frame.
  // Subscribed: the in-game performance overlay can change these too.
  useState(loadArcadeFx);
  const fx = useSyncExternalStore(subscribeArcadeFx, arcadeFx, arcadeFx);
  const renderer = useSyncExternalStore(subscribeArcadeRenderer, arcadeRenderer, arcadeRenderer);
  const cap60 = useSyncExternalStore(subscribeArcadeCap60, arcadeCap60, arcadeCap60);
  const { metal: hasMetal, headTracking: canTrack } = useMemo(() => nativeArcadeCapabilities(), []);
  const metalActive = hasMetal && renderer === "metal" && (!gameId || NATIVE_ARCADE_GAMES.has(gameId));
  const debugGroups = metalActive ? METAL_DEBUG3D_GROUPS : DEBUG3D_GROUPS;
  const { width: winW, height: winH } = useWindowDimensions();
  const dpr = PixelRatio.get() || 1;
  // Match NativeGameView.swift's game-pixel scale (`max(1, min(round(h/320), floor(w/160)))`) × DPR.
  const gameScale = Math.max(1, Math.min(Math.round(winH / 320), Math.floor(winW / 160)));
  const screenScale = Math.max(1, Math.round(gameScale * dpr));
  const resModes = resolutionModes(screenScale);
  const activeRes = activeResolutionMode(fx, screenScale);
  const updateFx = (patch: Partial<ArcadeFx>) => void saveArcadeFx(patch);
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
          <Stack.Toolbar.Menu icon={ICON_APPEARANCE} accessibilityLabel="Visual effects">
            {hasMetal ? (
              <Stack.Toolbar.Menu inline title="Renderer">
                {RENDERERS.map(([r, label]) => (
                  <Stack.Toolbar.MenuAction key={r} isOn={renderer === r} onPress={() => void saveArcadeRenderer(r)}>
                    {`Renderer: ${label}`}
                  </Stack.Toolbar.MenuAction>
                ))}
                {metalActive ? (
                  <Stack.Toolbar.MenuAction isOn={cap60} onPress={() => void saveArcadeCap60(!cap60)}>
                    60 FPS cap
                  </Stack.Toolbar.MenuAction>
                ) : null}
              </Stack.Toolbar.Menu>
            ) : null}
            <Stack.Toolbar.Menu inline title="3D quality">
              {QUALITY.map(([q, label]) => (
                <Stack.Toolbar.MenuAction key={q} isOn={fx.quality === q} onPress={() => updateFx({ quality: q })}>
                  {`Quality: ${label}`}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            <Stack.Toolbar.Menu inline title="Vignette">
              {VIGNETTE.map(([v, label]) => (
                <Stack.Toolbar.MenuAction key={v} isOn={fx.vignette === v} onPress={() => updateFx({ vignette: v })}>
                  {`Vignette: ${label}`}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            <Stack.Toolbar.Menu inline title="Resolution">
              {resModes.map((m) => (
                <Stack.Toolbar.MenuAction key={m.id} isOn={activeRes?.id === m.id} onPress={() => updateFx(m.patch)}>
                  {`Resolution: ${m.label}`}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            {gameId === "little-fire" && (
              <Stack.Toolbar.Menu title="Audio style">
                {AUDIO_STYLES.map(audioStyle => (
                  <Stack.Toolbar.MenuAction key={audioStyle} isOn={fx.audioStyle === audioStyle} onPress={() => updateFx({ audioStyle })}>
                    {AUDIO_STYLE_LABELS[audioStyle]}
                  </Stack.Toolbar.MenuAction>
                ))}
              </Stack.Toolbar.Menu>
            )}
            {gameId === "little-fire" && canTrack && (
              <Stack.Toolbar.MenuAction isOn={headTracking} onPress={() => {
                setMeta(TRACKING_KEY, headTracking ? "0" : "1");
                setHeadTracking(!headTracking);
              }}>
                Head tracking with compatible headphones
              </Stack.Toolbar.MenuAction>
            )}
            <Stack.Toolbar.Menu inline title="Effects volume">
              {VOLUME_LEVELS.map(([v, label]) => (
                <Stack.Toolbar.MenuAction key={v} isOn={fx.sfxVolume === v} onPress={() => updateFx({ sfxVolume: v })}>
                  {`Effects: ${label}`}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            <Stack.Toolbar.Menu inline title="Background volume">
              {VOLUME_LEVELS.map(([v, label]) => (
                <Stack.Toolbar.MenuAction key={v} isOn={fx.ambienceVolume === v} onPress={() => updateFx({ ambienceVolume: v })}>
                  {`Background: ${label}`}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            {gameId === "little-fire" ? (
              <Stack.Toolbar.MenuAction isOn={fx.vibration} onPress={() => updateFx({ vibration: !fx.vibration })}>
                Vibration
              </Stack.Toolbar.MenuAction>
            ) : null}
            <Stack.Toolbar.Menu inline title="Effects">
              <Stack.Toolbar.MenuAction isOn={fx.bloom} onPress={() => updateFx({ bloom: !fx.bloom })}>
                Bloom
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction isOn={fx.grain} onPress={() => updateFx({ grain: !fx.grain })}>
                Film grain
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction isOn={fx.weather} onPress={() => updateFx({ weather: !fx.weather })}>
                Weather
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction isOn={fx.taa} onPress={() => updateFx(toggleTaaPatch(fx, screenScale))}>
                Temporal AA
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          </Stack.Toolbar.Menu>
        ) : null}
        {pausable ? (
          // Developer overlays over the running game; sim views (paths, AI) join them here.
          <Stack.Toolbar.Menu icon={ICON_DEBUG} accessibilityLabel="Debug">
            <Stack.Toolbar.Menu inline title="Overlays">
              <Stack.Toolbar.MenuAction isOn={fx.perfOverlay} onPress={() => updateFx({ perfOverlay: !fx.perfOverlay })}>
                Performance overlay
              </Stack.Toolbar.MenuAction>
              {DEBUG_OVERLAYS.map(([key, label]) => (
                <Stack.Toolbar.MenuAction key={key} isOn={fx[key]} onPress={() => updateFx({ [key]: !fx[key] })}>
                  {label}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            <Stack.Toolbar.Menu inline title="Sound">
              <Stack.Toolbar.MenuAction isOn={fx.acoustics} onPress={() => updateFx({ acoustics: !fx.acoustics })}>
                Acoustic reflections
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
            <Stack.Toolbar.Menu inline title="Time">
              <Stack.Toolbar.MenuAction isOn={fx.slowMotion} onPress={() => updateFx({ slowMotion: !fx.slowMotion })}>
                Slow motion
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction onPress={() => updateFx({ skipNight: fx.skipNight + 1 })}>
                Skip to night
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          </Stack.Toolbar.Menu>
        ) : null}
        {pausable ? (
          <Stack.Toolbar.Menu icon={ICON_LAYERS} accessibilityLabel="G-Buffer and render passes">
            {debugGroups.map((g) => (
              <Stack.Toolbar.Menu key={g.title} inline title={g.title}>
                {g.views.map(([v, label]) => (
                  <Stack.Toolbar.MenuAction key={v} isOn={fx.debug3d === v} onPress={() => updateFx({ debug3d: v })}>
                    {label}
                  </Stack.Toolbar.MenuAction>
                ))}
              </Stack.Toolbar.Menu>
            ))}
          </Stack.Toolbar.Menu>
        ) : null}
        <Stack.Toolbar.Button icon={ICON_CLOSE} accessibilityLabel="Close game" onPress={() => router.back()}>
          Close
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <GamePauseContext.Provider value={pause}>{children}</GamePauseContext.Provider>
    </>
  );
}
