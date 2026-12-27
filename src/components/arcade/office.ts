/**
 * The Workspace (idle office) on desktop: builds the office from the store,
 * keeps it live as the workspace changes, and opens a clicked task or note in
 * the side preview pane. The office itself never writes anything.
 */

import { buildOffice } from "@cairn/shared/arcade/workspace/build";
import { toDateKey } from "@cairn/shared/arcade/workspace/week";
import type { OfficeData } from "@cairn/shared/arcade/workspace/data";
import type { Ref } from "@cairn/shared/arcade/workspace/layout";
import { OfficeRenderer } from "@cairn/shared/arcade/workspace/render";
import { parseSeen, type OfficeSeen } from "@cairn/shared/arcade/workspace/recap";
import { OfficeSim } from "@cairn/shared/arcade/workspace/sim";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { noteFilesClient } from "@/lib/ipc/notes";
import { useCairnStore } from "@/store";
import type { GameFactory } from "./game";
import { bindOfficeAgents, openOfficeSession } from "./office-agents";
import { createCanvasBackend } from "./pixel/canvas-backend";
import { playEvents } from "./sound";

type StoreState = ReturnType<typeof useCairnStore.getState>;

export function officeFromStore(s: StoreState = useCairnStore.getState()): OfficeData {
  const ws = s.workspaces.find((w) => w.id === s.activeWorkspaceId);
  return buildOffice({
    workspaceName: ws?.name ?? "Workspace",
    workspaceId: s.activeWorkspaceId,
    projects: s.projects,
    columns: s.columns,
    cards: s.cards,
    notes: s.notes,
  });
}

/** Store slices the office mirrors; a change to any of them rebuilds it. */
const watched = (s: StoreState) => [s.projects, s.columns, s.cards, s.notes, s.workspaces, s.activeWorkspaceId] as const;

/** How long a burst of changes (an agent editing ten cards) settles before the office redraws them. */
const SETTLE_MS = 250;

/** Milestone plants, per workspace (the demo office shares the workspace's set). */
const decorKey = (wsId: string | null) => `office_decor:${wsId ?? "default"}`;
function loadDecor(wsId: string | null): string[] {
  try {
    const raw = localStorage.getItem(decorKey(wsId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
function saveDecor(wsId: string | null, ids: string[]): void {
  try {
    localStorage.setItem(decorKey(wsId), JSON.stringify(ids));
  } catch {
    // Cosmetic only: the plants come back next session.
  }
}

const bestKey = (wsId: string | null) => `office_cairn_best:${wsId ?? "default"}`;
function loadCairnBest(wsId: string | null): number {
  try {
    const n = Number(localStorage.getItem(bestKey(wsId)));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}
function saveCairnBest(wsId: string | null, best: number): void {
  try {
    localStorage.setItem(bestKey(wsId), String(Math.floor(best)));
  } catch {
    // Cosmetic only: highest cairn record comes back if storage is free.
  }
}

/** The office when you last saw it, per workspace: what "while you were away" compares with. */
const seenKey = (wsId: string | null) => `office_seen:${wsId ?? "default"}`;
function loadSeen(wsId: string | null): OfficeSeen | null {
  try {
    return parseSeen(localStorage.getItem(seenKey(wsId)));
  } catch {
    return null;
  }
}
function saveSeen(wsId: string | null, seen: OfficeSeen | null): void {
  try {
    if (seen) localStorage.setItem(seenKey(wsId), JSON.stringify(seen));
  } catch {
    // Storage is full: the next recap compares with an older visit, or doesn't show.
  }
}

export function makeOfficeFactory(open: (ref: Ref) => void, onAgent: () => void = () => useCairnStore.getState().setView("agent")): GameFactory {
  return ({ canvas, width, height }) => {
    let wsId = useCairnStore.getState().activeWorkspaceId;
    const sim = new OfficeSim({ width, height, hud: NO_HUD, inputMode: "pointer", office: officeFromStore(), decor: loadDecor(wsId), best: loadCairnBest(wsId), seen: loadSeen(wsId) });
    const renderer = new OfficeRenderer(createCanvasBackend(canvas), sim);
    let last = watched(useCairnStore.getState());
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = useCairnStore.subscribe((s) => {
      const next = watched(s);
      if (next.every((v, i) => v === last[i])) return;
      last = next;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        sim.setData(officeFromStore());
        const id = useCairnStore.getState().activeWorkspaceId;
        if (id !== wsId) {
          wsId = id;
          sim.setDecor(loadDecor(id));
          sim.setBest(loadCairnBest(id));
          sim.setSeen(loadSeen(id));
        }
      }, SETTLE_MS);
    });
    // Overdue, "done this week" and the wall follow the date even if nothing is edited.
    let day = toDateKey(new Date());
    let frames = 0;
    // A note the AI is writing shows as a bubble over its desk until the write ends.
    const offStart = noteFilesClient.onAiWriteStarted(({ noteId }) => sim.setNoteWriting(noteId, true));
    const offEnd = noteFilesClient.onAiWriteEnded(({ noteId }) => sim.setNoteWriting(noteId, false));
    // Each running agent session has a robot, which goes where its tool calls do.
    const offAgents = bindOfficeAgents(sim);
    return {
      sim,
      update: () => {
        sim.step();
        playEvents(sim.cues);
        // A still pointer gets out of the way of the bare room.
        const cursor = sim.ambient && sim.t - sim.inputAt > 120 ? "none" : "";
        if (canvas.style.cursor !== cursor) canvas.style.cursor = cursor;
        if (++frames % 600 === 0 && toDateKey(new Date()) !== day) {
          day = toDateKey(new Date());
          sim.setData(officeFromStore());
        }
        if (sim.decorDirty) {
          saveDecor(wsId, [...sim.decor]);
          sim.decorDirty = false;
        }
        if (sim.bestDirty) {
          saveCairnBest(wsId, sim.cairn.best);
          sim.bestDirty = false;
        }
        if (sim.seenDirty) {
          saveSeen(wsId, sim.seen);
          sim.seenDirty = false;
        }
        for (const e of sim.events.splice(0)) {
          // The demo office has nothing real behind it.
          if (e.k === "open" && !sim.data.demo) open(e.ref);
          else if (e.k === "openAgent" && !openOfficeSession(e.session)) onAgent();
        }
      },
      render: () => {
        if (renderer.due) renderer.draw();
      },
      down: (x, y) => sim.down(x, y),
      move: (x, y) => sim.move(x, y),
      up: () => sim.up(),
      key: (code, down) => sim.setKey(code, down),
      resize: (w, h) => renderer.resize(w, h),
      dispose: () => {
        unsubscribe();
        offStart();
        offEnd();
        offAgents();
        // A refresh still waiting means the office shows an older workspace than the one now open.
        if (timer) clearTimeout(timer);
        else {
          sim.leave();
          saveSeen(wsId, sim.seen);
        }
      },
      get best() {
        return sim.best;
      },
    };
  };
}
