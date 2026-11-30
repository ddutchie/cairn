"use client";

/**
 * Hosts one arcade game: a canvas 320 game pixels tall, upscaled with
 * nearest-neighbour interpolation, stepping at 60 Hz with localStorage best
 * score persistence and live resize handling.
 */

import { reflectedWeapon } from "@cairn/shared/arcade/pixel/acoustics";
import { LittleFireSim } from "@cairn/shared/arcade/little-fire/sim";
import { useEffect, useRef, useState } from "react";
import { clamp } from "@cairn/shared/arcade/pixel/kinds";
import { arcadeFx, setArcadeFx, DEBUG3D_VIEWS } from "@cairn/shared/arcade/pixel/fx-settings";
import { ProfilerHud, HUD_W, hudContentH, hudScaleFor } from "@cairn/shared/arcade/pixel/profiler-hud";
import { gpuRenderStats } from "./pixel/canvas-backend";
import { canPause } from "@cairn/shared/arcade/pixel/pause";
import { storage } from "@/lib/storage";
import { AmbiencePlayer } from "./ambience";
import { playEvents, playImpactEcho, playSound, setSoundPaused } from "./sound";
import { clearedTasks, isRunOver, type ClearedTask } from "@cairn/shared/arcade/pixel/results";
import { RunResults } from "./RunResults";
import { useContainerDims } from "@/lib/viz/hooks";
import type { ArcadeData } from "./data";
import type { GameFactory, PixelGame } from "./game";

export const H = 320;
export const MIN_W = 180;
export const MAX_W = 960;
const STEP = 1000 / 60;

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
  const fpsRef = useRef<HTMLButtonElement>(null);
  const hudRef = useRef<HTMLCanvasElement>(null);
  const hudFrame = useRef<ProfilerHud | null>(null);
  if (hudFrame.current == null) hudFrame.current = new ProfilerHud();
  // Draggable profiler overlay: imperative left/top (no re-renders while
  // dragging); null position = default top-left corner. Double-click resets.
  const overlayRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ px: number; py: number; lx: number; ty: number } | null>(null);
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
  const k = Math.max(0.5, Math.min(width / gameW, height / H));

  useEffect(() => {
    const canvas = canvasRef.current;
    const box = boxRef.current;
    if (!canvas || !box) return;
    const scale = Math.max(0.5, box.clientHeight / H);
    const initialW = fit ? Math.round(clamp(Math.floor(box.clientWidth / scale), MIN_W, MAX_W)) : MIN_W;
    canvas.width = initialW;
    canvas.height = H;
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
    let acc = 0;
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
      acc = 0;
      if (document.hidden && canPause(game.sim.state)) setPause(true);
    };
    document.addEventListener("visibilitychange", onVisibility);

    let ended = false;
    let fpsFrames = 0;
    let fpsSince = performance.now();
    let drawMsSum = 0;
    const ambience = new AmbiencePlayer();
    const frame = (now: number) => {
      if (document.hidden) {
        wasHidden = true;
        acc = 0;
        ambience.stop();
        raf = requestAnimationFrame(frame);
        return;
      }
      if (wasHidden) {
        wasHidden = false;
        last = now;
        acc = 0;
      }
      acc += Math.min(100, now - last);
      last = now;
      if (pausedRef.current) acc = 0;
      while (acc >= STEP) {
        game.update();
        const fx = arcadeFx();
        const sim = game.sim;
        const reflection = sim instanceof LittleFireSim ? sim.weaponReflection : undefined;
        if (fx.debug3d === "acoustics" && sim instanceof LittleFireSim && sim.events.some(reflectedWeapon)) {
          console.debug("Arcade acoustics", { space: sim.cave ? "cave" : "overworld", tick: sim.t, reflection: reflection ?? null });
        }
        playEvents(sim.events, fx.acoustics ? reflection : undefined);
        if (sim instanceof LittleFireSim) {
          for (const cue of sim.soundCues) playSound(cue.event, { gain: cue.gain, pan: cue.pan, muffle: cue.muffle });
          sim.soundCues.length = 0;
        }
        acc -= STEP;
      }
      const over = isRunOver(game.sim);
      if (over !== ended) {
        ended = over;
        const titles = over && game.sim.cleared?.length ? clearedTasks(game.sim.cleared, data) : [];
        setResults(titles.length ? titles : null);
      }
      const t0 = performance.now();
      game.render(pausedRef.current ? 0 : acc / STEP);
      if (game.sim instanceof LittleFireSim && game.sim.impactEcho) {
        const echo = game.sim.impactEcho;
        game.sim.impactEcho = undefined;
        const fx = arcadeFx();
        if (!pausedRef.current && fx.acoustics) playImpactEcho(echo);
        if (fx.debug3d === "acoustics") console.debug("Arcade impact acoustics", echo);
      }
      const dt = performance.now() - t0;
      drawMsSum += dt;
      fpsFrames++;
      // Floating profiler overlay: own canvas + FPS pill in one draggable
      // strip (grab anywhere but the pill; double-click resets position).
      const overlay = overlayRef.current;
      const wantOverlay = arcadeFx().profHud || arcadeFx().showFps;
      if (overlay) overlay.style.display = wantOverlay ? "flex" : "none";
      const hud = hudRef.current;
      const prof = hudFrame.current;
      if (hud) hud.style.display = arcadeFx().profHud ? "block" : "none";
      if (hud && prof && arcadeFx().profHud) {
        prof.frame(dt);
        const hasMem = typeof (performance as unknown as { memory?: unknown }).memory !== "undefined";
        const s = hudScaleFor(boxRef.current?.clientWidth ?? 0);
        const w = HUD_W * s, h = hudContentH(hasMem) * s;
        if (hud.width !== w || hud.height !== h) {
          hud.width = w;
          hud.height = h;
        }
        const octx = hud.getContext("2d");
        if (octx) {
          octx.clearRect(0, 0, hud.width, hud.height);
          prof.draw(octx, 0, 0, s, gpuRenderStats());
        }
      }
      const el = fpsRef.current;
      if (el) {
        const show = arcadeFx().showFps;
        if (!show) {
          if (!el.hidden) el.hidden = true;
        } else {
          if (el.hidden) el.hidden = false;
          const elapsed = now - fpsSince;
          if (elapsed >= 500) {
            const fps = Math.round((fpsFrames * 1000) / elapsed);
            const avgMs = drawMsSum / Math.max(1, fpsFrames);
            const dbg = arcadeFx().debug3d;
            el.textContent = dbg === "off" ? `${fps} fps · ${avgMs.toFixed(1)} ms` : `${fps} fps · ${avgMs.toFixed(1)} ms · ${dbg}`;
            fpsFrames = 0;
            drawMsSum = 0;
            fpsSince = now;
          }
        }
      }
      ambience.update(game.sim.ambience, pausedRef.current || ended);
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
      game.dispose?.();
      ambience.stop();
      setSoundPaused(false);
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
    if (nextW === canvas.width) return;
    setGameW(nextW);
    game.resize(nextW, H);
    game.render();
  }, [width, height, fit]);

  const toGame = (e: React.PointerEvent): [number, number] => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * canvas.width, ((e.clientY - r.top) / r.height) * H];
  };

  return (
    <div
      ref={boxRef}
      className="relative flex flex-1 min-h-0 min-w-0 items-center justify-center overflow-hidden bg-[var(--background)] select-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        if (pausedRef.current) return resumeRef.current?.();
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
      <div
        ref={overlayRef}
        className="absolute left-2 top-2 flex items-start gap-2"
        style={{ display: "none", touchAction: "none", cursor: "grab" }}
        title="Drag to move · double-click to reset"
        onPointerDown={(e) => {
          if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
          const el = overlayRef.current;
          if (!el) return;
          el.setPointerCapture(e.pointerId);
          const r = el.getBoundingClientRect();
          const parent = el.parentElement!.getBoundingClientRect();
          dragRef.current = { px: e.clientX, py: e.clientY, lx: r.left - parent.left, ty: r.top - parent.top };
          e.preventDefault();
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          const el = overlayRef.current;
          if (!d || !el || !el.hasPointerCapture(e.pointerId)) return;
          el.style.left = `${Math.max(0, d.lx + e.clientX - d.px)}px`;
          el.style.top = `${Math.max(0, d.ty + e.clientY - d.py)}px`;
        }}
        onPointerUp={() => {
          dragRef.current = null;
        }}
        onDoubleClick={() => {
          const el = overlayRef.current;
          if (el) {
            el.style.left = "";
            el.style.top = "";
          }
        }}
      >
        <button
          ref={fpsRef}
          hidden
          type="button"
          title="Cycle 3D debug pass"
          aria-label="Cycle 3D debug pass"
          onClick={() => {
            const i = DEBUG3D_VIEWS.indexOf(arcadeFx().debug3d);
            const next = setArcadeFx({ debug3d: DEBUG3D_VIEWS[(i + 1) % DEBUG3D_VIEWS.length] });
            storage.set("arcadeFx", next);
          }}
          className="rounded bg-[color-mix(in_srgb,var(--background)_75%,transparent)] px-2 py-0.5 font-mono text-2xs text-[var(--text-primary)] cursor-pointer"
        />
        <canvas
          ref={hudRef}
          className="block touch-none"
          style={{ imageRendering: "pixelated" }}
          aria-hidden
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
