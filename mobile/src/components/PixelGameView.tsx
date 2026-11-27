import { memo, useContext, useEffect, useMemo, useRef, useState } from "react";
import { GamePauseContext } from "@/components/game-pause";
import { RunResultsCard } from "@/components/RunResultsCard";
import { listClearedTasks } from "@/db/arcade-results";
import type { AmbienceLevels } from "@cairn/shared/arcade/pixel/ambience";
import { playArcadeSound, releaseArcadeSounds, updateArcadeAmbience } from "@/games/pixel/arcade-audio";
import { isRunOver, type ClearedTask } from "@cairn/shared/arcade/pixel/results";
import { useRouter } from "expo-router";
import { AppState, PanResponder, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from "react-native";
import { Canvas, Image, type SkImage } from "@shopify/react-native-skia";
import { useSharedValue, type SharedValue } from "react-native-reanimated";
import { getMeta, setMeta } from "@/db";
import { useModalOpenHaptic } from "@/haptics";
import { hudFromInsets, type PixelHud } from "@/games/pixel/hud";
import { INK } from "@cairn/shared/arcade/pixel/painter";
import { arcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { SAMPLING } from "@/games/pixel/skia-backend";
import { useCornerSafeInsets } from "@/lib/use-corner-safe-insets";
import { useMotion } from "@/lib/use-motion";

/** What the host hands a game when it (re)builds it for a playfield size. */
export interface PixelGameSpec {
  /** Playfield in game pixels. */
  width: number;
  height: number;
  /** Safe area + rounded corners, in game pixels. */
  hud: PixelHud;
  /** Persisted best score. */
  best: number;
}

/** A pixel game as the host drives it: fixed 60 Hz steps, one snapshot per frame. */
export interface PixelGame<E extends string> {
  /** Events since the last frame; the host drains this (haptics). */
  readonly events: E[];
  readonly best: number;
  /** The sim's state, and the task titles cleared this run: together they fill the results card. */
  readonly state?: string;
  readonly cleared?: readonly string[];
  /** Ambient sound bed levels, when the game has them (fire, wind, tension, surf). */
  readonly ambience?: AmbienceLevels;
  /** Reduced motion: no shake, no freeze frames. */
  calm: boolean;
  step(): void;
  draw(): SkImage;
  /** Playfield or insets changed (fold/unfold): adapt in place so a run in progress carries on. */
  resize?(width: number, height: number, hud: PixelHud): void;
  /** Finger down at (x, y), game pixels. */
  down(x: number, y: number): void;
  /** Finger moved to (x, y); (dx, dy) since the last move. Game pixels. */
  move(x: number, y: number, dx: number, dy: number): void;
  /** Finger lifted normally. */
  up?(): void;
  /** Gesture cancelled by OS / parent responder. */
  cancel?(): void;
  /**
   * For games played with more than one finger (move and jump at once): each
   * finger by its own id, used instead of `down` / `move` / `up` above.
   */
  pointers?: {
    down(id: string, x: number, y: number): void;
    move(id: string, x: number, y: number): void;
    up(id: string): void;
  };
}

const STEP_MS = 1000 / 60;
/** Narrowest playfield, in game pixels; the scale factor is chosen to keep at least this. */
const MIN_GAME_W = 160;
const TARGET_GAME_H = 320;
/**
 * Most of the bottom safe area is only the home indicator, which the game can
 * draw under; reserve just this much (points) so the bottom HUD sits low.
 */
const MAX_BOTTOM_RESERVE = 12;

function loadBest(key: string): number {
  const n = parseInt(getMeta(key) ?? "", 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * Host for the hidden pixel games (Task Force, Wayfinder, Inbox Zero, Stacker,
 * Breakout). Measures whatever the route gives it (phone, folded or unfolded
 * Duo), picks a whole-number scale so every game pixel is the same size, builds
 * the game for that playfield, runs it at 60 Hz, scales each frame up with
 * nearest sampling, persists the best score under `bestKey` (device meta, never
 * synced) and pauses while the app is in the background.
 */
export function PixelGameView<E extends string>(props: {
  create: (spec: PixelGameSpec) => PixelGame<E>;
  bestKey: string;
  onEvent: (e: E) => void;
}) {
  useModalOpenHaptic();
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  return (
    <View
      style={styles.root}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setSize((prev) => (prev && prev.w === width && prev.h === height ? prev : { w: width, h: height }));
      }}
    >
      {size ? <Host {...props} width={size.w} height={size.h} /> : null}
    </View>
  );
}

function Host<E extends string>({
  create,
  bestKey,
  onEvent,
  width,
  height,
}: {
  create: (spec: PixelGameSpec) => PixelGame<E>;
  bestKey: string;
  onEvent: (e: E) => void;
  width: number;
  height: number;
}) {
  const safe = useCornerSafeInsets({ maxBottom: MAX_BOTTOM_RESERVE });
  const motion = useMotion();

  const k = Math.max(1, Math.min(Math.round(height / TARGET_GAME_H), Math.floor(width / MIN_GAME_W)));
  const gw = Math.ceil(width / k), gh = Math.ceil(height / k);
  const hud = useMemo(() => hudFromInsets(safe, k), [safe, k]);

  // The game lives for as long as the screen does: folding or unfolding
  // resizes it in place (state kept) when it can, and only a game without
  // `resize` is rebuilt, keeping the best score. useState holder, not a ref
  // read during render.
  const [holder] = useState(() => ({ key: "", game: null as PixelGame<E> | null }));
  const sizeKey = `${gw}x${gh}x${Object.values(hud).join(",")}`;
  if (holder.game?.resize && holder.key !== sizeKey) {
    holder.game.resize(gw, gh, hud);
    holder.key = sizeKey;
  } else if (holder.key !== sizeKey || !holder.game) {
    holder.game = create({ width: gw, height: gh, hud, best: Math.max(loadBest(bestKey), holder.game?.best ?? 0) });
    holder.key = sizeKey;
  }
  const game = holder.game;
  game.calm = motion.reduced;

  const frame = useSharedValue<SkImage | null>(null);
  const sizeKeyRef = useRef(sizeKey);
  sizeKeyRef.current = sizeKey;
  const [results, setResults] = useState<ClearedTask[] | null>(null);
  const router = useRouter();
  useEffect(() => releaseArcadeSounds, []);
  const background = useRef(AppState.currentState !== "active");
  const { paused, setPaused } = useContext(GamePauseContext);
  const held = useRef(paused);
  useEffect(() => {
    held.current = paused;
    // Let go of any drag, so nothing keeps steering when play resumes.
    if (paused) {
      if (game.cancel) game.cancel();
      else game.up?.();
    }
  }, [paused, game]);
  const emit = useRef(onEvent);
  useEffect(() => {
    emit.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    let raf = 0, last = performance.now(), acc = 0, saved = loadBest(bestKey), ended = false;
    let drawnKey = "";
    let prev1: SkImage | null = null;
    let prev2: SkImage | null = null;
    let frameNo = 0;
    const tick = (now: number) => {
      acc += Math.min(100, now - last);
      last = now;
      const stalled = background.current || held.current;
      if (stalled) acc = 0;
      let steps = 0;
      while (acc >= STEP_MS && steps < 3) {
        game.step();
        acc -= STEP_MS;
        steps++;
      }
      if (steps === 3) acc = 0;
      if (game.events.length) {
        for (const e of game.events) {
          emit.current(e);
          playArcadeSound(e);
        }
        game.events.length = 0;
      }
      const over = isRunOver(game);
      if (over !== ended) {
        ended = over;
        let found: ClearedTask[] = [];
        try {
          if (over && game.cleared?.length) found = listClearedTasks(game.cleared);
        } catch {
          // No database to match against: the game's own end screen is enough.
        }
        setResults(found.length ? found : null);
      }
      if (game.best > saved) {
        saved = game.best;
        setMeta(bestKey, String(saved));
      }
      if (!stalled || drawnKey !== sizeKeyRef.current) {
        // 30 fps mode (stopgap for hot scenes): the sim still steps at 60 Hz,
        // only the draw is halved. Reads the live toolbar setting, no restart.
        frameNo++;
        if (!arcadeFx().lowFps || (frameNo & 1) === 0 || drawnKey !== sizeKeyRef.current) {
          const next = game.draw();
          frame.value = next;
          if (prev2 && prev2 !== next) prev2.dispose();
          prev2 = prev1;
          prev1 = next;
          drawnKey = sizeKeyRef.current;
        }
      }
      updateArcadeAmbience(stalled || ended ? undefined : game.ambience);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      frame.value = null;
      if (prev2 && prev2 !== prev1) prev2.dispose();
      prev1?.dispose();
    };
  }, [game, bestKey, frame]);

  // Pause whenever the app isn't foregrounded, so time doesn't jump on return.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      background.current = s !== "active";
    });
    return () => sub.remove();
  }, []);

  const left = (width - gw * k) / 2;
  const pan = useMemo(() => {
    let lx = 0, ly = 0;
    const toGame = (px: number, py: number): [number, number] => [(px - left) / k, py / k];
    return PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (e) => {
        lx = 0;
        ly = 0;
        game.down(...toGame(e.nativeEvent.locationX, e.nativeEvent.locationY));
      },
      onPanResponderMove: (e, g) => {
        const [x, y] = toGame(e.nativeEvent.locationX, e.nativeEvent.locationY);
        game.move(x, y, (g.dx - lx) / k, (g.dy - ly) / k);
        lx = g.dx;
        ly = g.dy;
      },
      onPanResponderRelease: () => game.up?.(),
      onPanResponderTerminate: () => (game.cancel ? game.cancel() : game.up?.()),
    });
  }, [game, k, left]);

  const touch = useMemo(() => {
    const fingers = game.pointers;
    if (!fingers) return null;
    const each = (e: GestureResponderEvent, fn: (id: string, x: number, y: number) => void) => {
      for (const t of e.nativeEvent.changedTouches) fn(String(t.identifier), (t.locationX - left) / k, t.locationY / k);
    };
    return {
      onStartShouldSetResponder: () => true,
      onTouchStart: (e: GestureResponderEvent) => each(e, (id, x, y) => fingers.down(id, x, y)),
      onTouchMove: (e: GestureResponderEvent) => each(e, (id, x, y) => fingers.move(id, x, y)),
      onTouchEnd: (e: GestureResponderEvent) => each(e, (id) => fingers.up(id)),
      onTouchCancel: () => game.cancel?.(),
    };
  }, [game, k, left]);

  return (
    <View style={StyleSheet.absoluteFill}>
      {/* The card sits beside the touch surface, so pressing it is not a tap on the game. */}
      <View style={StyleSheet.absoluteFill} {...(touch ?? pan.panHandlers)}>
        <GameCanvas image={frame} width={gw * k} height={gh * k} left={left} />
      </View>
      {results ? <RunResultsCard tasks={results} bottom={safe.bottom + 12} onOpen={(id) => router.push({ pathname: "/card/[id]", params: { id } })} /> : null}
      {paused ? (
        <Pressable style={styles.paused} onPress={() => setPaused(false)} accessibilityRole="button" accessibilityLabel="Resume game">
          <Text style={styles.pausedTitle}>PAUSED</Text>
          <Text style={styles.pausedHint}>Tap to resume</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const GameCanvas = memo(function GameCanvas({ image, width, height, left }: { image: SharedValue<SkImage | null>; width: number; height: number; left: number }) {
  return (
    <Canvas style={{ position: "absolute", top: 0, left, width, height }} pointerEvents="none">
      <Image image={image} x={0} y={0} width={width} height={height} fit="fill" sampling={SAMPLING} />
    </Canvas>
  );
});

const styles = StyleSheet.create({
  // The games paint every pixel with their own fixed palette; this is their
  // ink, shown only before the first frame.
  root: { flex: 1, backgroundColor: INK, overflow: "hidden" },
  // Over the game's own palette, not the app theme.
  paused: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", gap: 6, backgroundColor: "rgba(11,13,20,0.72)" },
  pausedTitle: { color: "#fff2a0", fontSize: 28, fontWeight: "800", letterSpacing: 2 },
  pausedHint: { color: "#ffffff", fontSize: 15 },
});
