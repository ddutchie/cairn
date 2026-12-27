import { useRouter, type Href } from "expo-router";
import { getMeta, setMeta } from "@/db";
import { haptics } from "@/haptics";
import { PixelGameView, type PixelGame, type PixelGameSpec } from "@/components/PixelGameView";
import { skiaBackend } from "@/games/pixel/skia-backend";
import { loadOfficeData } from "@/db/arcade";
import { OfficeRenderer } from "@cairn/shared/arcade/workspace/render";
import { parseSeen, type OfficeSeen } from "@cairn/shared/arcade/workspace/recap";
import { OfficeSim } from "@cairn/shared/arcade/workspace/sim";

/** Poll the workspace this often (steps run at 60 Hz): the sim animates between polls. */
const POLL_STEPS = 180;

/** Milestone plants, per workspace (device-local, never synced). */
const decorKey = (wsId: string | null) => `office_decor:${wsId ?? "default"}`;
function loadDecor(wsId: string | null): string[] {
  try {
    const raw = getMeta(decorKey(wsId));
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const bestKey = (wsId: string | null) => `office_cairn_best:${wsId ?? "default"}`;
function loadCairnBest(wsId: string | null): number {
  try {
    const n = Number(getMeta(bestKey(wsId)));
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  } catch {
    return 0;
  }
}

/** The office when you last saw it, per workspace (device-local): what "while you were away" compares with. */
const seenKey = (wsId: string | null) => `office_seen:${wsId ?? "default"}`;
function loadSeen(wsId: string | null): OfficeSeen | null {
  try {
    return parseSeen(getMeta(seenKey(wsId)));
  } catch {
    return null;
  }
}

/**
 * The idle office (`/office`): your workspace mirrored live. A tap opens the
 * real card or note; the robot opens chat. Office events carry their ref, so
 * the host navigates synchronously on tap instead of via string events.
 */
export function WorkspaceGameView() {
  const router = useRouter();
  const openTask = (id: string) => router.push({ pathname: "/card/[id]", params: { id } } as Href);
  const openNote = (id: string) => router.push({ pathname: "/note/[id]", params: { id } } as Href);
  const openChat = () => router.push("/chat" as Href);

  function create({ width, height, hud }: PixelGameSpec): PixelGame<string> {
    let fp = "";
    let wsId: string | null = null;
    let sim: OfficeSim;
    try {
      const first = loadOfficeData();
      fp = first.fingerprint;
      wsId = first.workspaceId;
      sim = new OfficeSim({ width, height, hud, inputMode: "touch", seed: 7, office: first.office, decor: loadDecor(wsId), best: loadCairnBest(wsId), seen: loadSeen(wsId) });
    } catch {
      // DB not ready: the demo office stands in until the first poll lands.
      sim = new OfficeSim({ width, height, hud, inputMode: "touch", seed: 7 });
    }
    const renderer = new OfficeRenderer(skiaBackend, sim);
    let n = 0;
    const drain = () => {
      for (const e of sim.events.splice(0)) {
        haptics.selection();
        if (e.k === "open") {
          if (sim.data.demo) continue;
          if (e.ref.type === "task") openTask(e.ref.id);
          else openNote(e.ref.id);
        } else openChat();
      }
    };
    return {
      // Sounds only: taps navigate (and buzz) synchronously above.
      events: sim.cues,
      get best() {
        return sim.best;
      },
      get calm() {
        return sim.calm;
      },
      set calm(v) {
        sim.calm = v;
      },
      step: () => {
        sim.step();
        if (sim.decorDirty) {
          try {
            setMeta(decorKey(wsId), JSON.stringify([...sim.decor]));
            sim.decorDirty = false;
          } catch {
            // Device store busy: keep the flag and retry next step.
          }
        }
        if (sim.bestDirty) {
          try {
            setMeta(bestKey(wsId), String(sim.cairn.best));
            sim.bestDirty = false;
          } catch {
            // Device store busy: keep the flag and retry next step.
          }
        }
        if (sim.seenDirty) {
          try {
            setMeta(seenKey(wsId), JSON.stringify(sim.seen));
            sim.seenDirty = false;
          } catch {
            // Device store busy: keep the flag and retry next step.
          }
        }
        if (++n < POLL_STEPS) return;
        n = 0;
        try {
          const next = loadOfficeData();
          if (next.fingerprint !== fp) {
            fp = next.fingerprint;
            sim.setData(next.office);
            // The first load can fail: take up the real workspace's plants once it lands.
            if (next.workspaceId !== wsId) {
              wsId = next.workspaceId;
              sim.setDecor(loadDecor(wsId));
              sim.setBest(loadCairnBest(wsId));
              sim.setSeen(loadSeen(wsId));
            }
          }
        } catch {
          // DB mid-sync: keep the last good snapshot until the next poll.
        }
      },
      draw: () => renderer.draw(),
      get due() {
        return renderer.due;
      },
      resize: (w, h, h2) => renderer.resize(w, h, h2),
      down: (x, y) => {
        sim.down(x, y);
        drain();
      },
      move: (x, y) => sim.move(x, y),
      up: () => sim.up(),
      cancel: () => sim.cancel(),
    };
  }

  return <PixelGameView create={create} bestKey="office_best" onEvent={() => {}} />;
}
