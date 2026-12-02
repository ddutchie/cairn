import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { GamePauseContext } from "@/components/game-pause";
import { Stack, useRouter } from "expo-router";
import { ICON_APPEARANCE, ICON_CLOSE, ICON_LAYERS, ICON_PAUSE, ICON_PLAY, ICON_SOUND_OFF, ICON_SOUND_ON } from "@/components/toolbar-icons";
import { isArcadeMuted, setArcadeMuted } from "@/games/pixel/arcade-audio";
import { loadArcadeFx, saveArcadeFx } from "@/games/pixel/arcade-fx";
import { arcadeFx, subscribeArcadeFx, VOLUME_LEVELS, type ArcadeFx, type CrispLevel, type Debug3dView, type QualityTier, type VignetteLevel } from "@cairn/shared/arcade/pixel/fx-settings";

const VIGNETTE: [VignetteLevel, string][] = [["off", "Off"], ["soft", "Soft"], ["strong", "Strong"]];
const QUALITY: [QualityTier, string][] = [["low", "Low"], ["balanced", "Balanced"], ["high", "High"]];
const CRISP: [CrispLevel, string][] = [[0, "Off"], [2, "2×"], [4, "4×"]];
const GBUFFER_PASSES: [Debug3dView, string][] = [
  ["scene", "Scene (lit)"],
  ["depth", "Depth"],
  ["normal", "Normals"],
  ["acoustics", "Acoustics"],
];
const LIGHTING_PASSES: [Debug3dView, string][] = [
  ["ao", "GTAO"],
  ["gi", "SSGI"],
  ["ssr", "SSR"],
];
const POST_PASSES: [Debug3dView, string][] = [
  ["bloom", "Bloom"],
  ["rays", "God rays"],
  ["shadow", "Shadows"],
  ["wakes", "Wakes"],
];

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
  // Visual effects for the 3D games; the renderers read the shared setting each frame.
  // Subscribed: the in-game performance overlay can change these too.
  useState(loadArcadeFx);
  const fx = useSyncExternalStore(subscribeArcadeFx, arcadeFx, arcadeFx);
  const updateFx = (patch: Partial<ArcadeFx>) => void saveArcadeFx(patch);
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
        {pausable ? (
          <Stack.Toolbar.Menu icon={ICON_APPEARANCE} accessibilityLabel="Visual effects">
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
            <Stack.Toolbar.Menu inline title="Crisp 3D">
              {CRISP.map(([c, label]) => (
                <Stack.Toolbar.MenuAction key={c} isOn={fx.crisp === c} onPress={() => updateFx({ crisp: c })}>
                  {`Crisp: ${label}`}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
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
              <Stack.Toolbar.MenuAction isOn={fx.acoustics} onPress={() => updateFx({ acoustics: !fx.acoustics })}>
                Acoustic reflections
              </Stack.Toolbar.MenuAction>
              <Stack.Toolbar.MenuAction isOn={fx.perfOverlay} onPress={() => updateFx({ perfOverlay: !fx.perfOverlay })}>
                Performance overlay
              </Stack.Toolbar.MenuAction>
            </Stack.Toolbar.Menu>
          </Stack.Toolbar.Menu>
        ) : null}
        {pausable ? (
          <Stack.Toolbar.Menu icon={ICON_LAYERS} accessibilityLabel="G-Buffer and render passes">
            <Stack.Toolbar.MenuAction isOn={fx.debug3d === "off"} onPress={() => updateFx({ debug3d: "off" })}>
              Final composite
            </Stack.Toolbar.MenuAction>
            <Stack.Toolbar.Menu inline title="G-Buffer">
              {GBUFFER_PASSES.map(([v, label]) => (
                <Stack.Toolbar.MenuAction key={v} isOn={fx.debug3d === v} onPress={() => updateFx({ debug3d: v })}>
                  {label}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            <Stack.Toolbar.Menu inline title="Screen-space lighting">
              {LIGHTING_PASSES.map(([v, label]) => (
                <Stack.Toolbar.MenuAction key={v} isOn={fx.debug3d === v} onPress={() => updateFx({ debug3d: v })}>
                  {label}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
            <Stack.Toolbar.Menu inline title="Post & shadows">
              {POST_PASSES.map(([v, label]) => (
                <Stack.Toolbar.MenuAction key={v} isOn={fx.debug3d === v} onPress={() => updateFx({ debug3d: v })}>
                  {label}
                </Stack.Toolbar.MenuAction>
              ))}
            </Stack.Toolbar.Menu>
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
