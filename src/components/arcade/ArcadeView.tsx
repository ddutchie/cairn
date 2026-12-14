"use client";

/**
 * The Cairn Arcade: an easter egg. Five clicks on the workspace icon in the
 * sidebar unlock it; all game logic & pixel rendering live in @cairn/shared/arcade.
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, EyeOff, Maximize2, Minimize2, Volume2, VolumeX } from "lucide-react";
import type { Gpu3DGameId } from "@cairn/shared/arcade/bridge";
import { ArcadeMenu, CARTRIDGES } from "@cairn/shared/arcade/menu";
import { ArcadeRenderer } from "@cairn/shared/arcade/menu-render";
import { arcadeFx, arcadeScreenScale, subscribeArcadeFx } from "@cairn/shared/arcade/pixel/fx-settings";
import { GAME_REGISTRY, type PlayableGameId } from "@cairn/shared/arcade/registry";
import type { NativeArcadeCapabilities, NativeArcadePerfPayload } from "../../../shared/types/arcade";
import { arcadeClient } from "@/lib/ipc/arcade";
import { storage } from "@/lib/storage";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { warmWayfinderSea } from "@cairn/shared/arcade/wayfinder/sim";
import { useCairnStore } from "@/store";
import { IconButton } from "@/components/ui/icon-button";
import { ViewToolbar } from "@/components/ui/view-toolbar";
import { Tooltip } from "@/components/ui/tooltip";
import { PreviewPane } from "@/components/chat/PreviewPane";
import { buildArcadeData } from "./data";
import { makeOfficeFactory } from "./office";
import type { ArcadeGameId, GameFactory } from "./game";
import { createCanvasBackend } from "./pixel/canvas-backend";
import { NativeArcadeScreen } from "./NativeArcadeScreen";
import { loadBest, PixelScreen } from "./PixelScreen";
import { isMuted, setMuted } from "./sound";
import { ArcadeFxPopover, loadArcadeFx } from "./ArcadeFxPopover";

const NATIVE_METAL_GAMES = new Set<string>(["little-fire", "powder-run", "tideglass", "astro-miner", "wayfinder"]);
const RENDERER_KEY = "arcadeRenderer";
const CAP60_KEY = "arcadeCap60";

function isNativeMetalGame(id: ArcadeGameId | null): id is Gpu3DGameId {
  return id !== null && NATIVE_METAL_GAMES.has(id);
}

/**
 * Where this device keeps what a game saves between visits (Angler's tank, a
 * Little Fire run), or null for games that keep nothing.
 */
function saveKeyFor(id: PlayableGameId): string | null {
  const entry = GAME_REGISTRY[id];
  if (!entry.saveKey) return null;
  return entry.saveScope === "workspace" ? `${entry.saveKey}:${useCairnStore.getState().activeWorkspaceId ?? "none"}` : entry.saveKey;
}

function makeGameFactory(id: PlayableGameId): GameFactory {
  return ({ canvas, width, height, data, best }) => {
    const entry = GAME_REGISTRY[id];
    const saveKey = saveKeyFor(id);
    const write = (save: unknown): boolean => {
      if (!saveKey) return true;
      if (save === null) {
        storage.delete(saveKey);
        return true;
      }
      return storage.set(saveKey, save);
    };
    const { sim, renderer } = entry.create(createCanvasBackend(canvas, { screenScale: arcadeScreenScale }), {
      width,
      height,
      hud: NO_HUD,
      inputMode: "pointer",
      best,
      data,
      save: saveKey ? storage.get<unknown>(saveKey) : undefined,
    });
    return {
      sim,
      renderer,
      update: () => {
        sim.step();
        sim.persist?.(write);
      },
      // Leaving the game: let it save where it stands, then write that now.
      dispose: () => {
        sim.suspend?.();
        sim.persist?.(write);
      },
      render: (alpha) => renderer.draw(alpha),
      down: (x, y) => sim.down(x, y),
      move: (x, y, dx = 0, dy = 0) => sim.move(x, y, dx, dy),
      up: () => sim.up(),
      cancel: () => sim.cancel(),
      key: (code, down) => sim.setKey(code, down),
      stick: (x, y) => (sim as { setStick?: (x: number, y: number) => void }).setStick?.(x, y),
      setController: (on) => (sim as { setControllerConnected?: (connected: boolean) => void }).setControllerConnected?.(on),
      resize: (w, h) => renderer.resize(w, h),
      get best() {
        return sim.best;
      },
    };
  };
}

/** Every cartridge but the office, whose factory needs this view's callbacks. */
const GAMES: Record<PlayableGameId, GameFactory> = {
  "task-force": makeGameFactory("task-force"),
  stacker: makeGameFactory("stacker"),
  breakout: makeGameFactory("breakout"),
  wayfinder: makeGameFactory("wayfinder"),
  "inbox-zero": makeGameFactory("inbox-zero"),
  basecamp: makeGameFactory("basecamp"),
  tideglass: makeGameFactory("tideglass"),
  "powder-run": makeGameFactory("powder-run"),
  angler: makeGameFactory("angler"),
  "little-fire": makeGameFactory("little-fire"),
  "astro-miner": makeGameFactory("astro-miner"),
};

function makeMenuFactory(onPick: (id: ArcadeGameId) => void, onSelect: (id: ArcadeGameId) => void): GameFactory {
  return ({ canvas, width, height }) => {
    const bests = Object.fromEntries(CARTRIDGES.map((c) => [c.id, loadBest(c.id)])) as Partial<Record<ArcadeGameId, number>>;
    const menu = new ArcadeMenu({ width, height, hud: NO_HUD, inputMode: "pointer", bests, onSelect, onPick });
    const renderer = new ArcadeRenderer(createCanvasBackend(canvas), menu);
    return {
      sim: menu,
      update: () => {
        menu.step();
        // A slice of Wayfinder's sea per frame, so that game opens faster.
        warmWayfinderSea();
      },
      render: () => renderer.draw(),
      down: (x, y) => menu.down(x, y),
      move: (x, y) => menu.move(x, y),
      up: () => menu.up(),
      key: (code, down) => menu.setKey(code, down),
      resize: (w, h) => renderer.resize(w, h),
      best: 0,
    };
  };
}

export function ArcadeView() {
  const [game, setGame] = useState<ArcadeGameId | null>(null);
  const [menuSel, setMenuSel] = useState<ArcadeGameId>("office");
  const setArcadeUnlocked = useCairnStore((s) => s.setArcadeUnlocked);
  const setView = useCairnStore((s) => s.setView);
  const setActivePreviewItem = useCairnStore((s) => s.setActivePreviewItem);
  // The office opens tasks and notes beside itself, in the same preview pane chat uses.
  const preview = useCairnStore((s) => s.activePreviewItem ?? s.activeContextPanel);
  const centred = useCairnStore((s) => s.sessionPresentation === "center");
  const office = useMemo(() => makeOfficeFactory((ref) => setActivePreviewItem({ type: ref.type, id: ref.id }), () => setView("agent")), [setActivePreviewItem, setView]);
  // Chat takes the office's pixel style while the office is on screen.
  const setOfficeOpen = useCairnStore((s) => s.setOfficeOpen);
  useEffect(() => {
    if (game !== "office") return;
    setOfficeOpen(true);
    return () => setOfficeOpen(false);
  }, [game, setOfficeOpen]);
  const [muted, setMutedState] = useState(isMuted);
  // Saved visual effects reach the shared setting before any game draws.
  useState(loadArcadeFx);
  useEffect(() => {
    let style = arcadeFx().audioStyle;
    return subscribeArcadeFx(() => {
      if (style === arcadeFx().audioStyle) return;
      style = arcadeFx().audioStyle;
      storage.set("arcadeFx", arcadeFx());
    });
  }, []);
  const fx = useSyncExternalStore(subscribeArcadeFx, arcadeFx, arcadeFx);
  const [metalCaps, setMetalCaps] = useState<NativeArcadeCapabilities>({ metal: false, rayTracing: false });
  const [renderer, setRendererState] = useState<"metal" | "webgl">(() =>
    storage.get<string>(RENDERER_KEY) === "webgl" ? "webgl" : "metal",
  );
  const [cap60, setCap60State] = useState<boolean>(() => storage.get<boolean>(CAP60_KEY) === true);
  const [fxOpen, setFxOpen] = useState(false);
  const [metalFallbackFor, setMetalFallbackFor] = useState<string | null>(null);
  const [metalPerf, setMetalPerf] = useState<NativeArcadePerfPayload | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  useEffect(() => {
    if (!arcadeClient.isAvailable()) return;
    let alive = true;
    arcadeClient
      .capabilities()
      .then((caps) => {
        if (alive) setMetalCaps(caps);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const setRenderer = (next: "metal" | "webgl") => {
    storage.set(RENDERER_KEY, next);
    setRendererState(next);
    setMetalFallbackFor(null);
    setMetalPerf(null);
  };
  const setCap60 = (next: boolean) => {
    storage.set(CAP60_KEY, next);
    setCap60State(next);
  };
  const metalKey = game ? `${renderer}:${game}` : null;
  const useMetal =
    metalCaps.metal &&
    renderer === "metal" &&
    metalFallbackFor !== metalKey &&
    isNativeMetalGame(game);
  // A task opened from a run's results card sits beside the game, until you leave it.
  const [openedResult, setOpenedResult] = useState(false);
  const openTask = (id: string) => {
    setOpenedResult(true);
    setActivePreviewItem({ type: "task", id });
  };
  const leave = () => {
    if (game === "office" || openedResult) setActivePreviewItem(null);
    setOpenedResult(false);
    setGame(null);
  };

  // Read the workspace when a game starts, not on every store change, so a
  // background sync never restarts a run.
  const data = useMemo(() => {
    const s = useCairnStore.getState();
    return buildArcadeData({
      projects: s.projects,
      notes: s.notes,
      cards: s.cards,
      columns: s.columns,
      tags: s.tags,
      workspaceId: s.activeWorkspaceId,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read per game, see above
  }, [game]);

  const menu = useMemo(() => makeMenuFactory((id) => setGame(id), (id) => setMenuSel(id)), []);
  // Full screen: the game's own box fills the screen (the Metal view follows its box).
  const stageRef = useRef<HTMLDivElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(document.fullscreenElement != null);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    else void stageRef.current?.requestFullscreen().catch(() => {});
  };
  const title = game === "office" ? "The Workspace" : game ? CARTRIDGES.find((c) => c.id === game)?.name : undefined;

  return (
    <div className="flex flex-col flex-1 min-h-0 min-w-0">
      <ViewToolbar
        title={
          <span className="flex items-center gap-1.5">
            {game && (
              <IconButton label="Back to the arcade" onClick={leave} className="size-auto p-1">
                <ArrowLeft size={13} />
              </IconButton>
            )}
            {title ? `Arcade · ${title}` : "Arcade"}
          </span>
        }
        description={
          game === "office"
            ? "Your workspace as an office. Click a desk for its board and notes, and a card or note to open it."
            : data.demo
              ? "Playing with a demo workspace (yours is a bit empty)"
              : "Your workspace, as games. Nothing here changes it."
        }
        actions={
          <>
            {useMetal && fx.perfOverlay && metalPerf && (
              <Tooltip content={copiedReport ? "Copied Metal perf report" : "Click to copy full Metal perf report"}>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(metalPerf.report).then(() => {
                      setCopiedReport(true);
                      window.setTimeout(() => setCopiedReport(false), 1200);
                    }).catch(() => {});
                  }}
                  className="rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 font-mono text-2xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  MTL {Math.round(metalPerf.fps)} · GPU {metalPerf.gpuMs.toFixed(1)}ms · JS {metalPerf.jsMs.toFixed(1)}ms
                </button>
              </Tooltip>
            )}
            <span className="text-2xs text-[var(--text-tertiary)]">{game ? "Esc for the menu" : "Pick a game"}</span>
            <ArcadeFxPopover
              showAudioStyle={game === "little-fire"}
              metalAvailable={metalCaps.metal}
              renderer={renderer}
              onRendererChange={setRenderer}
              cap60={cap60}
              onCap60Change={setCap60}
              onOpenChange={setFxOpen}
            />
            {game && (
              <IconButton label="Full screen" pressed={fullscreen} onClick={toggleFullscreen} className="size-auto p-1">
                {fullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
              </IconButton>
            )}
            <IconButton
              label={muted ? "Turn sound on" : "Mute sound"}
              pressed={muted}
              onClick={() => {
                setMuted(!muted);
                setMutedState(!muted);
              }}
              className="size-auto p-1"
            >
              {muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
            </IconButton>
            <Tooltip content="Hide the Arcade again. Five clicks on the workspace icon bring it back.">
              <button
                type="button"
                onClick={() => {
                  setArcadeUnlocked(false);
                  setView("overview");
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]"
              >
                <EyeOff size={12} /> Hide from sidebar
              </button>
            </Tooltip>
          </>
        }
      />
      {game === "office" ? (
        <div ref={stageRef} className="flex flex-1 min-h-0 min-w-0 bg-[var(--background)]">
          <PixelScreen key="office" id="office" factory={office} data={data} onExit={leave} />
          {preview && !centred && <PreviewPane />}
        </div>
      ) : game ? (
        <div ref={stageRef} className="flex flex-1 min-h-0 min-w-0 bg-[var(--background)]">
          {useMetal ? (
            <NativeArcadeScreen
              key={`metal:${game}`}
              id={game}
              data={data}
              cap60={cap60}
              occluded={fxOpen}
              onExit={leave}
              onOpenTask={openTask}
              onPerf={setMetalPerf}
              onFallback={() => setMetalFallbackFor(metalKey)}
            />
          ) : (
            <PixelScreen key={game} id={game} factory={GAMES[game]} data={data} onExit={leave} onOpenTask={openTask} />
          )}
          {openedResult && preview && !centred && <PreviewPane />}
        </div>
      ) : (
        <>
          <div role="listbox" aria-label="Arcade games" className="sr-only">
            {CARTRIDGES.map((c) => (
              <button
                key={c.id}
                type="button"
                role="option"
                aria-selected={menuSel === c.id}
                onClick={() => {
                  setMenuSel(c.id);
                  setGame(c.id);
                }}
              >
                {c.name}
              </button>
            ))}
          </div>
          <PixelScreen key="menu" id="menu" factory={menu} data={data} />
        </>
      )}
    </div>
  );
}
