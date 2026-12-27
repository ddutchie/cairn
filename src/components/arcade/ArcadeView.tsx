"use client";

/**
 * The Cairn Arcade: an easter egg. Five clicks on the workspace icon in the
 * sidebar unlock it; all game logic & pixel rendering live in @cairn/shared/arcade.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, EyeOff, Maximize2, Minimize2, Volume2, VolumeX } from "lucide-react";
import { ArcadeMenu, CARTRIDGES } from "@cairn/shared/arcade/menu";
import { ArcadeRenderer } from "@cairn/shared/arcade/menu-render";
import { GAME_REGISTRY, type PlayableGameId } from "@cairn/shared/arcade/registry";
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
import { loadBest, PixelScreen } from "./PixelScreen";
import { isMuted, setMuted } from "./sound";

function makeGameFactory(id: PlayableGameId): GameFactory {
  return ({ canvas, width, height, data, best }) => {
    const entry = GAME_REGISTRY[id];
    const { sim, renderer } = entry.create(createCanvasBackend(canvas), {
      width,
      height,
      hud: NO_HUD,
      inputMode: "pointer",
      best,
      data,
    });
    return {
      sim,
      update: () => sim.step(),
      render: (alpha) => renderer.draw(alpha),
      down: (x, y) => sim.down(x, y),
      move: (x, y, dx = 0, dy = 0) => sim.move(x, y, dx, dy),
      up: () => sim.up(),
      cancel: () => sim.cancel(),
      key: (code, down) => sim.setKey(code, down),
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
  wayfinder: makeGameFactory("wayfinder"),
  "inbox-zero": makeGameFactory("inbox-zero"),
  stacker: makeGameFactory("stacker"),
  breakout: makeGameFactory("breakout"),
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
  // Full screen: the game's own box fills the screen.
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
            <span className="text-2xs text-[var(--text-tertiary)]">{game ? "Esc for the menu" : "Pick a game"}</span>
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
          <PixelScreen key={game} id={game} factory={GAMES[game]} data={data} onExit={leave} onOpenTask={openTask} />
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
