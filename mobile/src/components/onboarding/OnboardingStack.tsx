import { useEffect, useMemo, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { Canvas, Group, Path } from "@shopify/react-native-skia";
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { AudioLines, Check, FolderCheck, PenLine, Sparkles, Wrench, type LucideIcon } from "lucide-react-native";

import { haptics } from "@/haptics";
import { stepProgress, type OnboardingStep } from "@/lib/first-run-setup";
import { layoutSlabs, slabFaces, SLAB_DEFAULTS, type Point } from "@cairn/shared/ui/slabs";
import { useMotion } from "@/lib/use-motion";
import { surfaceTint, useIsDark, useTheme } from "@/theme";

/** Room above the pile for the newest slab to fall from. */
const DROP_PAD = 30;
const GLYPH = 16;

const STEP_GLYPHS: Record<OnboardingStep, LucideIcon> = {
  welcome: PenLine,
  workspace: FolderCheck,
  ai: Sparkles,
  tools: Wrench,
  voice: AudioLines,
  done: Check,
};

function polygon(points: Point[], dy: number): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${(p.y + dy).toFixed(1)}`).join(" ") + " Z";
}

/**
 * The first-run progress: a pile of square slabs drawn like the Cairn app icon,
 * one per step. Each step puts a narrower slab on the pile, in the accent colour
 * with that step's glyph, and the ones under it turn grey, so a finished setup
 * reads as the icon. Moving on drops the new slab in with a settling haptic;
 * going back just lifts it off. Under reduce motion slabs appear without moving.
 *
 * Drawn with Skia from theme colours only; the box is sized for the whole pile up
 * front, so the screen below it never shifts.
 */
export function OnboardingStack({ steps, step }: { steps: readonly OnboardingStep[]; step: OnboardingStep }) {
  const t = useTheme();
  const isDark = useIsDark();
  const motion = useMotion();
  const { index, total } = stepProgress(steps, step);
  const count = index + 1;
  const { slabs, height } = useMemo(() => layoutSlabs(count, total), [count, total]);

  // Shade for side faces and the outline: toward black on both themes.
  const shade = isDark ? t.background : t.textPrimary;
  const greys = useMemo(
    () =>
      slabs.map((s) => {
        const pct = isDark ? Math.min(0.62, 0.2 + 0.1 * s.index) : Math.max(0.1, 0.7 - 0.14 * s.index);
        return surfaceTint(t.textPrimary, pct, t.surface);
      }),
    [slabs, isDark, t.textPrimary, t.surface],
  );

  // A slab drops in whenever the pile grows, including when the stack first
  // shows (the flow opening, or the hand-over into setup). Going back doesn't.
  const seen = useRef<number | null>(null);
  const drop = useSharedValue(0);
  const fade = useSharedValue(1);
  useEffect(() => {
    const prev = seen.current;
    seen.current = count;
    if (prev !== null && count <= prev) return;
    if (motion.reduced) return;
    drop.set(-DROP_PAD);
    fade.set(0);
    fade.set(withTiming(1, { duration: 140 }));
    drop.set(withSpring(0, { damping: 11, stiffness: 150, mass: 0.8 }));
    const timer = setTimeout(() => haptics.settle(), 210);
    return () => clearTimeout(timer);
  }, [count, motion.reduced, drop, fade]);

  const dropTransform = useDerivedValue(() => [{ translateY: drop.get() }]);
  const topOpacity = useDerivedValue(() => fade.get());
  const glyphStyle = useAnimatedStyle(() => ({ opacity: fade.get(), transform: [{ translateY: drop.get() }] }));

  const top = slabs[slabs.length - 1];
  const Glyph = STEP_GLYPHS[step] ?? Check;
  const width = SLAB_DEFAULTS.width;

  return (
    <View
      style={[s.box, { width, height: height + DROP_PAD }]}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`Step ${count} of ${total}`}
      accessibilityValue={{ min: 1, max: total, now: count }}
    >
      <Canvas style={StyleSheet.absoluteFill} pointerEvents="none">
        {slabs.map((slab, i) => {
          const f = slabFaces(slab);
          const face = slab.top ? t.accent : greys[i];
          const body = (
            <Group key={slab.index}>
              <Path path={polygon(f.left, DROP_PAD)} color={surfaceTint(shade, 0.22, face)} />
              <Path path={polygon(f.right, DROP_PAD)} color={surfaceTint(shade, 0.42, face)} />
              <Path path={polygon(f.top, DROP_PAD)} color={face} />
              <Path path={polygon(f.outline, DROP_PAD)} color={shade} style="stroke" strokeWidth={2} strokeJoin="round" />
            </Group>
          );
          return slab.top ? (
            <Group key={slab.index} transform={dropTransform} opacity={topOpacity}>
              {body}
            </Group>
          ) : (
            body
          );
        })}
      </Canvas>
      {top ? (
        <Animated.View
          pointerEvents="none"
          style={[s.glyph, { left: top.cx - GLYPH / 2, top: top.cy + DROP_PAD - GLYPH / 2 }, glyphStyle]}
        >
          <Glyph size={GLYPH} color={t.accentFg} strokeWidth={2.25} />
        </Animated.View>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  box: { alignSelf: "center" },
  glyph: { position: "absolute", width: GLYPH, height: GLYPH },
});
