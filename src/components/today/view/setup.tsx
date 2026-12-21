"use client";

/**
 * Today view: setup.
 *
 * Split out of `../today-view.tsx`, which re-exports every part so existing
 * imports keep working.
 */
import type { TodayState } from "../../../../shared/today/brief";
import { CairnStack } from "../today-stack";
import { Button } from "@/components/ui/button";
import { TimePicker } from "@/components/ui/time-picker";
import { Toggle } from "@/components/ui/toggle";
import { Play } from "lucide-react";
import { useState } from "react";
import { SourceChip } from "./primitives";

// ── Setup (Today is off) ────────────────────────────────────────────────────

export function TodaySetup({ state, onEnable }: {
  state: TodayState;
  onEnable: (time: string, weekdaysOnly: boolean, runNow: boolean) => Promise<void>;
}) {
  const [time, setTime] = useState(state.time);
  const [weekdaysOnly, setWeekdaysOnly] = useState(state.weekdaysOnly);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const turnOn = async (runNow: boolean) => {
    setBusy(true);
    setFailed(null);
    try { await onEnable(time, weekdaysOnly, runNow); } catch (e) { setFailed(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  };
  const connectors = state.apps;

  return (
    <div className="max-w-[640px] mx-auto py-10">
      <CairnStack counts={{ need: 3, prep: 2, fyi: 4 }} className="mb-6" />
      <h2 className="text-lg font-semibold">Start each day with Today</h2>
      <p className="text-sm text-[var(--text-secondary)] mt-2 leading-relaxed">
        Each morning Cairn reads the boards of your {state.projects.length === 1 ? "project" : `${state.projects.length} projects`} and
        your connected apps, then sorts what it finds into what needs you, what it has already drafted for you, and what is moving
        without you. It only reads: nothing is sent, posted or changed until you act on it.
      </p>

      <div className="mt-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] shadow-elev-1 p-4 space-y-4">
        <div className="flex items-center gap-3 text-sm">
          <span className="text-[var(--text-secondary)] w-24">Refresh at</span>
          <div className="w-32"><TimePicker ariaLabel="Refresh at" value={time} onChange={(v) => setTime(v || "07:00")} /></div>
          <label className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
            <Toggle checked={weekdaysOnly} onCheckedChange={setWeekdaysOnly} label="Weekdays only" />
            Weekdays only
          </label>
        </div>
        <div className="text-sm">
          <span className="text-[var(--text-secondary)]">Connected apps it will read</span>
          <div className="flex flex-wrap gap-1.5 mt-2">
            <SourceChip name="Board, notes and automations" ok />
            {connectors.map((c) => <SourceChip key={c.id} name={c.name} ok />)}
            {connectors.length === 0 && (
              <span className="text-xs text-[var(--text-tertiary)]">No connectors yet. Add Slack, Work IQ, GitHub or Atlassian in Settings → Tools.</span>
            )}
          </div>
          <p className="text-2xs text-[var(--text-tertiary)] mt-2">
            Uses the connectors attached to your projects or to all projects. You can leave projects and apps out later. Gathered content is sent to your configured model.
          </p>
        </div>
      </div>

      <div className="flex gap-2 mt-5">
        <Button variant="accent" disabled={busy} onClick={() => void turnOn(true)}>
          <Play size={12} /> Turn on and run now
        </Button>
        <Button variant="outline" disabled={busy} onClick={() => void turnOn(false)}>
          Turn on
        </Button>
      </div>
      {failed && <p className="text-xs text-[var(--danger)] mt-3">Couldn&apos;t turn Today on: {failed}</p>}
      <p className="text-2xs text-[var(--text-tertiary)] mt-3">It also appears in Automations as &ldquo;Today&rdquo;, with its run history.</p>
    </div>
  );
}

