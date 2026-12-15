"use client";

/**
 * Hosts one arcade game: a canvas 320 game pixels tall, upscaled with
 * nearest-neighbour interpolation, stepping at 60 Hz with localStorage best
 * score persistence and live resize handling.
 */

import { reflectedWeapon } from "@cairn/shared/arcade/pixel/acoustics";
import { useEffect, useRef, useState } from "react";
import { clamp } from "@cairn/shared/arcade/pixel/kinds";
import { arcadeFx, setArcadeFx, setArcadeScreenScale } from "@cairn/shared/arcade/pixel/fx-settings";
import { mountPerfOverlay } from "./perf-overlay";
import { createFrameProbe } from "@cairn/shared/arcade/pixel/hitch";
import { StepClock } from "@cairn/shared/arcade/pixel/step-clock";
import { gpuRenderStats } from "./pixel/canvas-backend";
import { canPause } from "@cairn/shared/arcade/pixel/pause";
import { storage } from "@/lib/storage";
import { AmbiencePlayer } from "./ambience";
import { MusicPlayer, withStingers } from "./music";
import { monitorFireAudio, playEvents, playImpactEcho, playSound, setSoundPaused } from "./sound";
import { clearedTasks, isRunOver, type ClearedTask } from "@cairn/shared/arcade/pixel/results";
import { RunResults } from "./RunResults";
import { useContainerDims } from "@/lib/viz/hooks";
import type { ArcadeData } from "./data";
import type { GameFactory, PixelGame } from "./game";
import { FeedbackGate } from "@cairn/shared/arcade/little-fire/feedback";
import { createGamepadPoller, rumbleGamepad } from "./gamepad";

export const H = 320;
export const MIN_W = 180;
export const MAX_W = 960;

export const bestKey = (id: string) => `arcadeBest:${id}`;

export function loadBest(id: string): number {
  const n = storage.get<unknown>(bestKey(id));
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : 0;
}

export function PixelScreen({
  id,
  factory,
  data,
  fit = true,
  onExit,
  onOpenTask,
}: {
  id: string;
  factory: GameFactory;
  data: ArcadeData;
  fit?: boolean;
  onExit?: () => void;
  /** Given, a finished run shows what it cleared and this opens one. */
  onOpenTask?: (id: string) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<PixelGame | null>(null);
  const resumeRef = useRef<(() => void) | null>(null);
  const exitRef = useRef(onExit);
  useEffect(() => {
    exitRef.current = onExit;
  }, [onExit]);

  const [paused, setPaused] = useState(false);
  const [results, setResults] = useState<ClearedTask[] | null>(null);
  const pausedRef = useRef(false);

  const { width, height } = useContainerDims(boxRef);
  const [gameW, setGameW] = useState(MIN_W);
  const gameWRef = useRef(MIN_W);
  useEffect(() => {
    gameWRef.current = gameW;
  }, [gameW]);
  const k = Math.max(0.5, Math.min(width / gameW, height / H));
  useEffect(() => {
    if (width <= 0 || height <= 0) return;
    let active = true;
    let mq: MediaQueryList | null = null;
    const publish = () => {
      if (!active) return;
      const dpr = window.devicePixelRatio || 1;
      setArcadeScreenScale(Math.max(1, Math.round(k * dpr)));
    };
    const watchDpr = () => {
      mq = window.matchMedia?.(`(resolution: ${window.devicePixelRatio || 1}dppx)`) ?? null;
      mq?.addEventListener("change", onDprChange, { once: true });
    };
    const onDprChange = () => {
      publish();
      watchDpr();
    };
    publish();
    watchDpr();
    return () => {
      active = false;
      mq?.removeEventListener("change", onDprChange);
    };
  }, [k, width, height]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = boxRef.current;
    if (!canvas || !box) return;
    const scale = Math.max(0.5, box.clientHeight / H);
    const initialW = fit ? Math.round(clamp(Math.floor(box.clientWidth / scale), MIN_W, MAX_W)) : MIN_W;
    canvas.width = initialW;
    canvas.height = H;
    gameWRef.current = initialW;
    setGameW(initialW);

    let best = loadBest(id);
    const game = factory({ canvas, width: initialW, height: H, data, best });
    gameRef.current = game;
    // Reduce Motion: the games drop screen shake, flashes and idle movement.
    const reduceMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const applyCalm = () => {
      game.sim.calm = !!reduceMotion?.matches;
    };
    applyCalm();
    reduceMotion?.addEventListener("change", applyCalm);

    let raf = 0;
    let last = performance.now();
    const clock = new StepClock();
    let wasHidden = document.hidden;

    // Keys the game is holding, let go when it pauses so nothing stays stuck down.
    const held = new Set<string>();
    const cancelPointer = () => {
      if (game.cancel) game.cancel();
      else game.up();
    };
    const setPause = (next: boolean) => {
      if (next) {
        for (const code of held) game.key(code, false);
        held.clear();
        cancelPointer();
      }
      pausedRef.current = next;
      setSoundPaused(next);
      setPaused(next);
    };
    setPause(false);
    resumeRef.current = () => setPause(false);

    const onVisibility = () => {
      wasHidden = true;
      clock.reset();
      if (document.hidden && canPause(game.sim.state)) setPause(true);
    };
    document.addEventListener("visibilitychange", onVisibility);

    let ended = false;
    const perf = mountPerfOverlay(box, (patch) => storage.set("arcadeFx", setArcadeFx(patch)), {
      title: () => `${id} ${canvas.width}x${canvas.height} (desktop)`,
    });
    const stopAudioMonitor = id === "little-fire"
      ? monitorFireAudio(lines => { game.sim.audioStats = lines; }) : undefined;
    const probe = createFrameProbe(game.sim, game.renderer ?? {});
    const ambience = new AmbiencePlayer();
    const music = new MusicPlayer();
    const feedback = id === "little-fire" ? new FeedbackGate() : undefined;
    const gamepad = createGamepadPoller({
      key: (code, down) => { game.key(code, down); },
      stick: (x, y) => game.stick?.(x, y),
      onActive: () => game.setController?.(true),
    });
    const frame = (now: number) => {
      if (document.hidden) {
        wasHidden = true;
        clock.reset();
        gamepad.reset();
        ambience.stop();
        music.stop();
        perf.idle();
        raf = requestAnimationFrame(frame);
        return;
      }
      if (wasHidden) {
        wasHidden = false;
        last = now;
        clock.reset();
      }
      gamepad.poll(pausedRef.current);
      const gap = Math.min(100, now - last);
      last = now;
      let steps = 0;
      if (pausedRef.current) clock.reset();
      else steps = clock.advance(gap, Infinity);
      const stepStart = performance.now();
      for (let i = 0; i < steps; i++) {
        game.update();
        probe.stepped();
        const fx = arcadeFx();
        const sim = game.sim;
        if (feedback && fx.vibration && (sim as { controllerConnected?: boolean }).controllerConnected && sim.events) {
          const pulses = feedback.take(sim.events as string[], sim.soundCues ?? [], now);
          if (pulses) rumbleGamepad(pulses);
        }
        const reflection = sim.weaponReflection;
        if (fx.debug3d === "acoustics" && sim.acousticDebug && sim.events?.some((e) => typeof e === "string" && !!reflectedWeapon(e))) {
          console.debug("Arcade acoustics", { ...sim.acousticDebug, reflection: reflection ?? null });
        }
        playEvents(withStingers(music, sim.events, pausedRef.current), fx.acoustics ? reflection : undefined, id === "little-fire" ? fx.audioStyle : "original");
        if (sim.soundCues) {
          const audioStyle = id === "little-fire" ? fx.audioStyle : "original";
          for (const cue of sim.soundCues) playSound(cue.event, { gain: cue.gain, pan: cue.pan, muffle: cue.muffle, audioStyle });
          sim.soundCues.length = 0;
        }
      }
      const stepMs = performance.now() - stepStart;
      const over = isRunOver(game.sim);
      if (over !== ended) {
        ended = over;
        const titles = over && game.sim.cleared?.length ? clearedTasks(game.sim.cleared, data) : [];
        setResults(titles.length ? titles : null);
      }
      const t0 = performance.now();
      game.render(pausedRef.current ? 0 : clock.alpha);
      if (game.sim.impactEcho) {
        const echo = game.sim.impactEcho;
        game.sim.impactEcho = undefined;
        const fx = arcadeFx();
        if (!pausedRef.current && fx.acoustics) playImpactEcho(echo);
        if (fx.debug3d === "acoustics") console.debug("Arcade impact acoustics", echo);
      }
      const drawMs = performance.now() - t0;
      const stats = gpuRenderStats();
      perf.frame(now, drawMs, stats, box.clientWidth, { step: stepMs, steps, draw: drawMs, tick: performance.now() - stepStart, late: Math.max(0, stepStart - now), kb: stats.uploadKb, ...probe.read(stats.tris) });
      ambience.update(game.sim.ambience, pausedRef.current || ended);
      music.update(game.sim.music, pausedRef.current || ended);
      if (game.best > best) {
        best = game.best;
        storage.set(bestKey(id), best);
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const down = e.type === "keydown";
      if (down) game.setController?.(false);
      if (pausedRef.current) {
        // Paused: Space, Enter or P resume, Escape leaves, and the game hears nothing.
        if (down && !e.repeat) {
          if (e.code === "Escape") exitRef.current?.();
          else if (e.code === "Space" || e.code === "Enter" || e.code === "KeyP") setPause(false);
        }
        if (e.code === "Space" || e.code === "Escape") e.preventDefault();
        return;
      }
      if (down && e.code === "KeyP" && canPause(game.sim.state)) {
        e.preventDefault();
        if (!e.repeat) setPause(true);
        return;
      }
      if (down && e.code === "Escape") {
        // The game gets first refusal (Wayfinder uses it to leave an island).
        // Mid-run Escape then pauses, so a run is never lost to one key press.
        e.preventDefault();
        if (e.repeat || game.key("Escape", true)) return;
        if (canPause(game.sim.state)) setPause(true);
        else exitRef.current?.();
        return;
      }
      if (el && el.closest("button,a,[role='button'],[role='menuitem']")) return;
      if (e.repeat && (e.code === "Space" || e.code === "Enter")) {
        e.preventDefault();
        return;
      }
      if (game.key(e.code, down)) {
        if (down) held.add(e.code);
        e.preventDefault();
      }
      if (!down) held.delete(e.code);
    };
    const onUp = () => game.up();
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", cancelPointer);

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("visibilitychange", onVisibility);
      reduceMotion?.removeEventListener("change", applyCalm);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", cancelPointer);
      gamepad.reset();
      game.dispose?.();
      perf.destroy();
      ambience.stop();
      music.stop();
      setSoundPaused(false);
      stopAudioMonitor?.();
      gameRef.current = null;
    };
  }, [id, factory, data, fit]);

  useEffect(() => {
    if (!fit || !width || !height) return;
    const canvas = canvasRef.current;
    const game = gameRef.current;
    if (!canvas || !game?.resize) return;
    const scale = Math.max(0.5, height / H);
    const nextW = Math.round(clamp(Math.floor(width / scale), MIN_W, MAX_W));
    if (nextW === gameWRef.current) return;
    gameWRef.current = nextW;
    setGameW(nextW);
    game.resize(nextW, H);
    game.render();
  }, [width, height, fit]);

  const toGame = (e: React.PointerEvent): [number, number] => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    // Game pixels, not canvas pixels: at Double/Full resolution the canvas holds 2× or 4× as many.
    return [((e.clientX - r.left) / r.width) * gameWRef.current, ((e.clientY - r.top) / r.height) * H];
  };

  return (
    <div
      ref={boxRef}
      className="relative flex flex-1 min-h-0 min-w-0 items-center justify-center overflow-hidden bg-[var(--background)] select-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        if (pausedRef.current) return resumeRef.current?.();
        gameRef.current?.setController?.(false);
        gameRef.current?.down(...toGame(e));
      }}
      onPointerMove={(e) => {
        if (!pausedRef.current) gameRef.current?.move(...toGame(e));
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="relative" style={{ width: gameW * k, height: H * k }}>
        <canvas
          ref={canvasRef}
          className="block touch-none"
          style={{ width: "100%", height: "100%", imageRendering: "pixelated" }}
          aria-label="Arcade game"
        />
      </div>
      {results && onOpenTask && <RunResults tasks={results} onOpen={onOpenTask} />}
      {paused && (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-[color-mix(in_srgb,var(--background)_70%,transparent)]"
        >
          <span className="text-lg text-[var(--text-primary)]">Paused</span>
          <span className="text-xs text-[var(--text-primary)]">Click or press Space to resume · Esc to leave</span>
        </div>
      )}
    </div>
  );
}
