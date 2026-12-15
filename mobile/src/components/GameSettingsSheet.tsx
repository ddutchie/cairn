import { useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type StyleProp, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { haptics } from "@/haptics";
import { foldHalves } from "@/lib/fold";
import { useFold } from "@/lib/use-fold";
import { type as typeScale } from "@/theme";
import {
  arcadeCap60,
  arcadeRenderer,
  saveArcadeCap60,
  saveArcadeFx,
  saveArcadeRenderer,
  subscribeArcadeCap60,
  subscribeArcadeRenderer,
  type ArcadeRenderer,
} from "@/games/pixel/arcade-fx";
import { NATIVE_ARCADE_GAMES, nativeArcadeCapabilities } from "@modules/native-arcade";
import {
  activeResolutionMode,
  arcadeFx,
  AUDIO_STYLES,
  AUDIO_STYLE_LABELS,
  DEBUG3D_GROUPS,
  METAL_ONLY_DEBUG3D,
  resolutionModes,
  subscribeArcadeFx,
  toggleTaaPatch,
  VOLUME_LEVELS,
  type ArcadeFx,
  type Debug3dGroup,
  type DebugOverlayKey,
  type QualityTier,
  type VignetteLevel,
} from "@cairn/shared/arcade/pixel/fx-settings";

/**
 * The games' own palette, lifted from `shared/arcade/pixel/painter.ts`: the ink
 * rim and accent bar of `bevelPanel`, the blue face and skirt of `bevelButton`,
 * cream type and amber highlights. Not the app theme, so the panel reads as part
 * of the pixel game the way the HUD and the attract screens do.
 */
const INK = "#07090f";
/** `bevelPanel`'s ink, one step off the background so the rim still reads as a line. */
const RIM = "#0a0f1e";
const PANEL = "#12192b";
/** Title bar strip, the same blue as the HUD's own header bars. */
const BAR = "#1a2340";
const LINE = "#1e2842";
/** `bevelButton`'s face, with its catchlight above and its skirt below. */
const FACE = "#283f66";
const FACE_TOP = "#4a6c9e";
const SKIRT = "#16233a";
/** Recessed readout behind a stepper's value, the way the HUD insets its counters. */
const WELL = "#0b1220";
const WELL_TOP = "#050912";
const WELL_BOTTOM = "#2a3a5c";
const TEXT = "#fff1cd";
const DIM = "#8c9ab8";
const AMBER = "#ffca76";
const AMBER_TOP = "#fff3c4";
const AMBER_SKIRT = "#c98a3d";

/** Menlo on iOS, the platform monospace on Android: blocky, uniform, pixel-ish. */
const PIXEL_FONT = Platform.select({ ios: "Menlo", default: "monospace" });

type Tab = "graphics" | "audio" | "dev";

const QUALITY: readonly (readonly [QualityTier, string])[] = [["low", "LOW"], ["balanced", "BALANCED"], ["high", "HIGH"]];
const VIGNETTE: readonly (readonly [VignetteLevel, string])[] = [["off", "OFF"], ["soft", "SOFT"], ["strong", "STRONG"]];
const RENDERERS: readonly (readonly [ArcadeRenderer, string])[] = [["metal", "METAL"], ["webgl", "WEBGL"]];
const METAL_DEBUG3D_GROUPS: readonly Debug3dGroup[] = [
  { title: "Output", views: [["off", "Final"]] },
  { title: "Surfaces", views: [["albedo", "Albedo"], ["normal", "Normals"], ["scene", "Lit scene"]] },
  { title: "Ray tracing", views: [["ao", "AO"], ["gi", "GI"], ["ssr", "Reflections"], ["shadow", "Shadows"], ["rays", "God rays"], ...METAL_ONLY_DEBUG3D] },
];
/** The Developer tab's overlay switches, in order. */
const DEBUG_OVERLAYS: readonly (readonly [DebugOverlayKey, string])[] = [
  ["colliders", "Colliders"], ["debugPaths", "Paths"], ["debugAi", "Foe AI"], ["debugSounds", "Sound cues"],
  ["debugLights", "Light budget"], ["debugChunks", "Cave chunks"], ["hearingMap", "Hearing map"],
];

/**
 * The game's settings as a small pixel-styled panel over the running game.
 *
 * A native toolbar menu closes on every action tap, and a full-height sheet
 * hides the game you are adjusting, so this is a compact console-style panel
 * pinned to the bottom: a title bar, three tabs, and one-line rows whose value
 * you step with `<` / `>`. The screen above stays visible, so vignette,
 * resolution and the debug views can be judged while the game keeps running.
 */
export function GameSettingsSheet({
  visible,
  onClose,
  gameId,
  screenScale,
  headTracking,
  onHeadTracking,
}: {
  visible: boolean;
  onClose: () => void;
  gameId?: string;
  /** Device pixels per game pixel, for the resolution presets. */
  screenScale: number;
  headTracking: boolean;
  onHeadTracking: (on: boolean) => void;
}) {
  const [tab, setTab] = useState<Tab>("graphics");
  const fx = useSyncExternalStore(subscribeArcadeFx, arcadeFx, arcadeFx);
  const renderer = useSyncExternalStore(subscribeArcadeRenderer, arcadeRenderer, arcadeRenderer);
  const cap60 = useSyncExternalStore(subscribeArcadeCap60, arcadeCap60, arcadeCap60);
  const { metal: hasMetal, headTracking: canTrack } = useMemo(() => nativeArcadeCapabilities(), []);
  const metalActive = hasMetal && renderer === "metal" && (!gameId || NATIVE_ARCADE_GAMES.has(gameId));
  const debugGroups = metalActive ? METAL_DEBUG3D_GROUPS : DEBUG3D_GROUPS;
  const resModes = useMemo(() => resolutionModes(screenScale), [screenScale]);
  const activeRes = activeResolutionMode(fx, screenScale);
  const littleFire = gameId === "little-fire";
  const update = (patch: Partial<ArcadeFx>) => {
    haptics.selection();
    void saveArcadeFx(patch);
  };

  // A bottom panel would straddle the iPhone Duo's vertical crease: in book pose it
  // takes the far half instead, and in laptop pose it stays inside the bottom half.
  const fold = useFold();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const foldStyle = useMemo<ViewStyle | null>(() => {
    if (!fold) return null;
    const half = foldHalves(fold, fold.axis === "vertical" ? windowWidth : windowHeight).after;
    return fold.axis === "vertical"
      ? { width: Math.max(240, half - insets.right), alignSelf: "flex-end", maxHeight: "88%", marginRight: insets.right }
      : { maxHeight: Math.min(half, windowHeight * 0.62) };
  }, [fold, windowWidth, windowHeight, insets.right]);

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <View style={[styles.fill, { paddingBottom: insets.bottom + 8, paddingHorizontal: 10 }]}>
        {/* Swallows taps on the game behind the panel; the game itself stays visible. */}
        <Pressable style={styles.fill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close settings" />
        <View style={[styles.frame, foldStyle]}>
          <View style={styles.accent} />
          <View style={styles.titleBar}>
            <View style={styles.titleBlock}>
              <Text style={styles.title} numberOfLines={1}>
                GAME SETTINGS
              </Text>
            </View>
            <PixelButton label="Close settings" onPress={onClose} style={styles.titleClose}>
              X
            </PixelButton>
          </View>

          <View style={styles.tabs}>
            {(["graphics", "audio", "dev"] as const).map((id) => (
              <PixelButton
                key={id}
                label={`${id === "dev" ? "Developer" : id} settings`}
                active={tab === id}
                selected={tab === id}
                onPress={() => {
                  haptics.selection();
                  setTab(id);
                }}
                style={styles.tab}
              >
                {id === "graphics" ? "GRAPHICS" : id === "audio" ? "AUDIO" : "DEV"}
              </PixelButton>
            ))}
          </View>

          <ScrollView style={styles.scroll}>
            {tab === "graphics" ? (
              <>
                {hasMetal ? (
                  <StepperRow
                    label="RENDERER"
                    options={RENDERERS}
                    value={renderer}
                    onChange={(r) => {
                      haptics.selection();
                      void saveArcadeRenderer(r);
                    }}
                  />
                ) : null}
                {metalActive ? (
                  <ToggleRow
                    label="60 FPS CAP"
                    value={cap60}
                    onChange={(on) => {
                      haptics.selection();
                      void saveArcadeCap60(on);
                    }}
                  />
                ) : null}
                <StepperRow label="QUALITY" options={QUALITY} value={fx.quality} onChange={(quality) => update({ quality })} />
                <StepperRow
                  label="RESOLUTION"
                  options={resModes.map((m) => [m.id, m.shortLabel.toUpperCase()] as const)}
                  value={activeRes?.id}
                  onChange={(id) => {
                    const mode = resModes.find((m) => m.id === id);
                    if (mode) update(mode.patch);
                  }}
                />
                <StepperRow label="VIGNETTE" options={VIGNETTE} value={fx.vignette} onChange={(vignette) => update({ vignette })} />
                <ToggleRow label="BLOOM" value={fx.bloom} onChange={(on) => update({ bloom: on })} />
                <ToggleRow label="FILM GRAIN" value={fx.grain} onChange={(on) => update({ grain: on })} />
                <ToggleRow label="WEATHER" value={fx.weather} onChange={(on) => update({ weather: on })} />
                <ToggleRow label="TEMPORAL AA" value={fx.taa} onChange={() => update(toggleTaaPatch(fx, screenScale))} />
              </>
            ) : null}

            {tab === "audio" ? (
              <>
                {littleFire ? (
                  <StepperRow
                    label="AUDIO STYLE"
                    options={AUDIO_STYLES.map((a) => [a, AUDIO_STYLE_LABELS[a].toUpperCase()] as const)}
                    value={fx.audioStyle}
                    onChange={(audioStyle) => update({ audioStyle })}
                  />
                ) : null}
                <StepperRow
                  label="FX VOLUME"
                  options={VOLUME_LEVELS.map(([v, label]) => [v, label.toUpperCase()] as const)}
                  value={fx.sfxVolume}
                  onChange={(sfxVolume) => update({ sfxVolume })}
                />
                <StepperRow
                  label="AMBIENCE"
                  options={VOLUME_LEVELS.map(([v, label]) => [v, label.toUpperCase()] as const)}
                  value={fx.ambienceVolume}
                  onChange={(ambienceVolume) => update({ ambienceVolume })}
                />
                {littleFire && canTrack ? (
                  <ToggleRow
                    label="HEAD TRACKING"
                    value={headTracking}
                    onChange={(on) => {
                      haptics.selection();
                      onHeadTracking(on);
                    }}
                  />
                ) : null}
                {littleFire ? <ToggleRow label="VIBRATION" value={fx.vibration} onChange={(on) => update({ vibration: on })} /> : null}
              </>
            ) : null}

            {tab === "dev" ? (
              <>
                <ToggleRow label="PERF OVERLAY" value={fx.perfOverlay} onChange={(on) => update({ perfOverlay: on })} />
                <ToggleRow label="SLOW MOTION" value={fx.slowMotion} onChange={(on) => update({ slowMotion: on })} />
                <ToggleRow label="ACOUSTICS" value={fx.acoustics} onChange={(on) => update({ acoustics: on })} />
                <ActionRow label="SKIP TO NIGHT" action="SKIP" onPress={() => update({ skipNight: fx.skipNight + 1 })} />
                <ChipsRow
                  label="OVERLAYS"
                  chips={DEBUG_OVERLAYS.map(([key, label]) => ({
                    key,
                    label,
                    active: fx[key],
                    onPress: () => update({ [key]: !fx[key] }),
                  }))}
                />
                {debugGroups.map((g) => (
                  <ChipsRow
                    key={g.title}
                    label={g.title.toUpperCase()}
                    chips={g.views.map(([view, label]) => ({
                      key: view,
                      label,
                      active: fx.debug3d === view,
                      onPress: () => update({ debug3d: view }),
                    }))}
                  />
                ))}
              </>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/** A chunky pixel button: hard rim, darker bottom edge, amber when on. */
function PixelButton({
  children,
  label,
  onPress,
  active = false,
  selected,
  style,
}: {
  children: ReactNode;
  label: string;
  onPress: () => void;
  active?: boolean;
  /** Accessible selected state, when the button is a tab or a toggle. */
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? undefined : { selected }}
      style={({ pressed }) => [styles.btn, active && styles.btnActive, pressed && styles.btnPressed, style]}
    >
      <Text style={[styles.btnText, active && styles.btnTextActive]} numberOfLines={1}>
        {children}
      </Text>
    </Pressable>
  );
}

/** One-line row: label on the left, `< value >` on the right. */
function StepperRow<T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly (readonly [T, string])[];
  value: T | undefined;
  onChange: (value: T) => void;
}) {
  const index = Math.max(0, options.findIndex(([v]) => v === value));
  const shown = options[index]?.[1] ?? "—";
  const step = (dir: 1 | -1) => {
    const next = options[(index + dir + options.length) % options.length];
    if (next) onChange(next[0]);
  };
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel} numberOfLines={1}>
        {label}
      </Text>
      <View style={styles.stepper}>
        <PixelButton label={`${label}: previous`} onPress={() => step(-1)} style={styles.stepBtn}>
          {"<"}
        </PixelButton>
        <View style={styles.stepWell}>
          <Text style={styles.stepValue} numberOfLines={1}>
            {shown}
          </Text>
        </View>
        <PixelButton label={`${label}: next`} onPress={() => step(1)} style={styles.stepBtn}>
          {">"}
        </PixelButton>
      </View>
    </View>
  );
}

/** One-line row with an ON/OFF button. */
function ToggleRow({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel} numberOfLines={1}>
        {label}
      </Text>
      <PixelButton
        label={`${label}: ${value ? "on" : "off"}`}
        active={value}
        selected={value}
        onPress={() => onChange(!value)}
        style={styles.toggle}
      >
        {value ? "ON" : "OFF"}
      </PixelButton>
    </View>
  );
}

/** One-line row whose button runs the action. */
function ActionRow({ label, action, onPress }: { label: string; action: string; onPress: () => void }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel} numberOfLines={1}>
        {label}
      </Text>
      <PixelButton label={`${label}: ${action.toLowerCase()}`} onPress={onPress} style={styles.toggle}>
        {action}
      </PixelButton>
    </View>
  );
}

interface ChipDef {
  key: string;
  label: string;
  active: boolean;
  onPress: () => void;
}

/** A labelled block of wrapping chips, for the debug views that need more than a stepper. */
function ChipsRow({ label, chips }: { label: string; chips: ChipDef[] }) {
  return (
    <View style={styles.chipBlock}>
      <Text style={styles.chipLabel}>{label}</Text>
      <View style={styles.chips}>
        {chips.map((chip) => (
          <PixelButton
            key={chip.key}
            label={chip.label}
            active={chip.active}
            selected={chip.active}
            onPress={chip.onPress}
            style={styles.chip}
          >
            {chip.label.toUpperCase()}
          </PixelButton>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },

  // `bevelPanel`: an ink rim, then a 2px accent bar across the top. Square corners throughout.
  frame: {
    backgroundColor: RIM,
    padding: 2,
    maxHeight: "52%",
    width: "100%",
    maxWidth: 560,
    alignSelf: "center",
    boxShadow: "4px 5px 0 rgba(7, 9, 15, 0.45)",
  },
  accent: { height: 2, backgroundColor: AMBER },

  titleBar: { flexDirection: "row", gap: 2, backgroundColor: BAR },
  titleBlock: { flex: 1, justifyContent: "center", paddingHorizontal: 8, paddingVertical: 6 },
  title: { ...typeScale.micro, fontFamily: PIXEL_FONT, fontWeight: "700", letterSpacing: 1.6, color: AMBER },
  titleClose: { minWidth: 38, alignItems: "center", justifyContent: "center" },

  tabs: { flexDirection: "row", gap: 2, paddingTop: 2 },
  tab: { flex: 1, minHeight: 32 },

  scroll: { flexShrink: 1, backgroundColor: PANEL },

  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: LINE,
    minHeight: 38,
  },
  rowLabel: { flex: 1, ...typeScale.micro, fontFamily: PIXEL_FONT, letterSpacing: 0.8, color: DIM },

  stepper: { flexDirection: "row", alignItems: "center", gap: 3 },
  stepBtn: { minWidth: 32, minHeight: 30 },
  // A recessed readout, so a value reads as a counter rather than a label.
  stepWell: {
    minWidth: 78,
    paddingHorizontal: 6,
    paddingVertical: 5,
    backgroundColor: WELL,
    borderTopWidth: 1,
    borderTopColor: WELL_TOP,
    borderBottomWidth: 1,
    borderBottomColor: WELL_BOTTOM,
  },
  stepValue: { ...typeScale.micro, fontFamily: PIXEL_FONT, fontWeight: "700", letterSpacing: 0.6, color: AMBER, textAlign: "center" },
  toggle: { minWidth: 60, minHeight: 30 },

  chipBlock: { paddingHorizontal: 8, paddingTop: 6, paddingBottom: 5, borderBottomWidth: 1, borderBottomColor: LINE, gap: 5 },
  chipLabel: { ...typeScale.micro, fontFamily: PIXEL_FONT, letterSpacing: 0.8, color: DIM },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 3 },
  chip: { paddingHorizontal: 6, paddingVertical: 4, minHeight: 26 },

  // `bevelButton`: a face with a catchlight along the top and a skirt below it, inside an ink rim.
  btn: {
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: FACE,
    borderColor: RIM,
    borderTopWidth: 1,
    borderTopColor: FACE_TOP,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderBottomWidth: 2,
    borderBottomColor: SKIRT,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  btnActive: { backgroundColor: AMBER, borderTopColor: AMBER_TOP, borderBottomColor: AMBER_SKIRT },
  btnPressed: { opacity: 0.72 },
  btnText: { ...typeScale.micro, fontFamily: PIXEL_FONT, fontWeight: "700", letterSpacing: 0.8, color: TEXT },
  btnTextActive: { color: INK },
});
