"use client";

/**
 * Today view: settings.
 *
 * Split out of `../today-view.tsx`, which re-exports every part so existing
 * imports keep working.
 */
import type { TodayProjectFacts, TodaySettings as TodaySettingsValue, TodayState } from "../../../../shared/today/brief";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { ModalShell } from "@/components/ui/modal-shell";
import { PanelHeading } from "@/components/ui/panel";
import { TimePicker } from "@/components/ui/time-picker";
import { Toggle } from "@/components/ui/toggle";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { useCairnStore } from "@/store";
import { Check, Download, RotateCcw, Settings2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";

export function TodaySettings({ state, onSchedule, onSettings, onDisable, onExport, onRebuild }: {
  state: TodayState;
  onSchedule: (time: string, weekdaysOnly: boolean) => Promise<void>;
  onSettings: (settings: TodaySettingsValue) => Promise<void>;
  onDisable: () => Promise<void>;
  onExport: () => Promise<{ filePath: string } | null>;
  onRebuild: () => void;
}) {
  const flip = (list: string[], id: string, on: boolean) => (on ? list.filter((x) => x !== id) : [...list, id]);
  const [open, setOpen] = useState(false);
  const [time, setTime] = useState(state.time);
  const [weekdaysOnly, setWeekdaysOnly] = useState(state.weekdaysOnly);
  // A saved schedule updates the fields in place. Remounting would close the dialog and lose the
  // button its focus returns to.
  const [savedSchedule, setSavedSchedule] = useState({ time: state.time, weekdaysOnly: state.weekdaysOnly });
  if (savedSchedule.time !== state.time || savedSchedule.weekdaysOnly !== state.weekdaysOnly) {
    setSavedSchedule({ time: state.time, weekdaysOnly: state.weekdaysOnly });
    setTime(state.time);
    setWeekdaysOnly(state.weekdaysOnly);
  }
  const [exported, setExported] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const attempt = async (what: string, fn: () => Promise<void>): Promise<boolean> => {
    try { await fn(); setFailed(null); return true; } catch (e) { setFailed(`${what}: ${e instanceof Error ? e.message : String(e)}`); return false; }
  };
  // Toggles apply one at a time, each to the settings the last one left, so a quick second click
  // doesn't overwrite the first with a stale list.
  const latest = useRef(state.settings);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  useEffect(() => { if (pending.current === 0) latest.current = state.settings; }, [state.settings]);
  const change = (what: string, edit: (s: TodaySettingsValue) => TodaySettingsValue) => {
    pending.current += 1;
    queue.current = queue.current.then(async () => {
      const before = latest.current;
      const next = edit(before);
      latest.current = next;
      if (!(await attempt(what, () => onSettings(next)))) latest.current = before;
      pending.current -= 1;
    });
  };
  const settingsButton = useRef<HTMLButtonElement>(null);
  const scheduleChanged = time !== state.time || weekdaysOnly !== state.weekdaysOnly;
  const close = () => { setOpen(false); setFailed(null); setTime(state.time); setWeekdaysOnly(state.weekdaysOnly); };
  return (
    <>
      <Button ref={settingsButton} variant="ghost" size="sm" onClick={() => setOpen(true)} aria-haspopup="dialog"><Settings2 size={12} /> Settings</Button>
      <ModalShell
        open={open}
        returnFocusRef={settingsButton}
        onClose={close}
        size="md"
        scrollable
        title={<span className="flex items-center gap-2"><Settings2 size={14} className="text-[var(--text-tertiary)]" /> Today settings</span>}
        subtitle="One brief for this workspace"
        footer={
          <>
            <Button variant="ghost" size="sm" className="mr-auto text-[var(--danger)]" onClick={async () => { if (await attempt("Couldn't turn Today off", onDisable)) setOpen(false); }}>Turn off Today</Button>
            <Button variant="ghost" size="sm" onClick={close}>Cancel</Button>
            <Button variant="accent" size="sm" onClick={async () => { if (!scheduleChanged || await attempt("Couldn't save the schedule", () => onSchedule(time, weekdaysOnly))) close(); }}>
              <Check size={11} className="mr-1" /> Save
            </Button>
          </>
        }
      >
        <div className="space-y-5">
          {failed && <p role="alert" className="text-xs text-[var(--danger)]">{failed}</p>}
          <div>
            <div className="text-sm text-[var(--text-tertiary)] mb-1.5">Schedule</div>
            <div className="flex flex-wrap items-center gap-4 text-xs">
              <div className="w-32"><TimePicker ariaLabel="Schedule" value={time} onChange={(v) => setTime(v || "07:00")} /></div>
              <label className="flex items-center gap-2 text-[var(--text-secondary)]">
                <Toggle checked={weekdaysOnly} onCheckedChange={setWeekdaysOnly} label="Weekdays only" /> Weekdays only
              </label>
              {state.nextRunAt && (
                <span className="ml-auto text-2xs text-[var(--text-tertiary)]">
                  Next run {new Date(state.nextRunAt).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}
                </span>
              )}
            </div>
          </div>
          <SettingsList
            title="Projects"
            hint="Today reads the board of each project that's on, and the apps attached to it. Changes apply straight away."
            items={state.projects.map((p) => ({ id: p.id, name: p.name, on: !state.settings.excludedProjects.includes(p.id) }))}
            onToggle={(id, on) => change("Couldn't change the projects", (s) => ({ ...s, excludedProjects: flip(s.excludedProjects, id, on) }))}
          />
          <SettingsList
            title="Apps"
            hint="Apps that are off aren't offered to the run at all."
            empty="No apps are attached to the projects that are on."
            items={state.apps.map((a) => a.web
              ? { id: a.id, name: a.name, on: state.settings.webApps.includes(a.id) && !state.settings.excludedApps.includes(a.id), hint: "Web search, off until you turn it on. A search can carry what Cairn read in your other apps to this service." }
              : { id: a.id, name: a.name, on: !state.settings.excludedApps.includes(a.id) })}
            onToggle={(id, on) => change("Couldn't change the apps", (s) => (state.apps.find((a) => a.id === id)?.web
              // A web app is on only when it's in webApps; clearing it from excludedApps too keeps one switch.
              ? { ...s, webApps: on ? [...new Set([...s.webApps, id])] : s.webApps.filter((x) => x !== id), excludedApps: s.excludedApps.filter((x) => x !== id) }
              : { ...s, excludedApps: flip(s.excludedApps, id, on) }))}
          />
          <div className="border-t border-[var(--border-subtle)] pt-4 space-y-4">
            <SettingsAction
              title="Rebuild brief"
              hint={state.running ? "A run is gathering now." : "Looks back 24 hours (72 on a Monday) instead of only since the last run, to find what earlier runs missed. Items you marked done stay done."}
            >
              <Button size="sm" variant="outline" disabled={state.running} onClick={() => { onRebuild(); setOpen(false); }}>
                <RotateCcw size={12} /> Rebuild
              </Button>
            </SettingsAction>
            <SettingsAction
              title="Export data"
              hint={exported ?? "The last run's settings, prompt, steps and the content Cairn read, as one JSON file, for debugging."}
              breakAll={!!exported}
            >
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    const r = await onExport();
                    if (r) setExported(r.filePath);
                  } catch (e) { setExported(`Export failed: ${e instanceof Error ? e.message : String(e)}`); }
                }}
              >
                <Download size={12} /> Export
              </Button>
            </SettingsAction>
          </div>
        </div>
      </ModalShell>
    </>
  );
}

/** A settings row with a title and one line on the left, its button on the right. */

function SettingsAction({ title, hint, breakAll, children }: { title: string; hint: string; breakAll?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div className="min-w-0">
        <div className="text-sm text-[var(--text-tertiary)]">{title}</div>
        <p className={cn("text-2xs text-[var(--text-tertiary)] mt-0.5 leading-relaxed", breakAll && "break-all")}>{hint}</p>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function SettingsList({ title, hint, empty, items, onToggle }: {
  title: string; hint: string; empty?: string;
  items: Array<{ id: string; name: string; on: boolean; hint?: string }>;
  onToggle: (id: string, on: boolean) => void;
}) {
  return (
    <div>
      <div className="text-sm text-[var(--text-tertiary)]">{title}</div>
      <p className="text-2xs text-[var(--text-tertiary)] mt-0.5 mb-2 leading-relaxed">{hint}</p>
      {items.length === 0 && empty && <p className="text-2xs text-[var(--text-tertiary)]">{empty}</p>}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
        {items.map((it) => (
          <label key={it.id} className={cn("flex gap-2 text-xs text-[var(--text-secondary)] min-w-0", it.hint ? "items-start sm:col-span-2" : "items-center")}>
            <Toggle checked={it.on} onCheckedChange={(on) => onToggle(it.id, on)} label={it.name} />
            <span className="min-w-0">
              <span className="block truncate">{it.name}</span>
              {it.hint && <span className="block text-2xs text-[var(--text-tertiary)] leading-relaxed mt-0.5">{it.hint}</span>}
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

// ── Your projects (computed by Cairn) ───────────────────────────────────────

export function ProjectsSection({ facts }: { facts: TodayProjectFacts[] }) {
  const { setActiveProject, setView } = useCairnStore(useShallow((s) => ({ setActiveProject: s.setActiveProject, setView: s.setView })));
  if (facts.length === 0) return null;
  const open = (projectId: string) => { setActiveProject(projectId); setView("board"); };
  return (
    <section className="mt-9">
      <PanelHeading title="Your projects" note="From your boards, notes and automations, worked out by Cairn" />
      <div className="grid gap-2.5 grid-cols-1 @2xl:grid-cols-2 @5xl:grid-cols-3">
        {facts.map((f) => {
          // Card lists stop at a few; the count is the full one.
          const chips: Array<{ label: string; list: string[]; count?: number; warn?: boolean }> = [
            { label: "due today", list: f.dueToday.map((c) => c.title), count: f.counts.dueToday },
            { label: "overdue", list: f.overdue.map((c) => `${c.title} · due ${c.dueDate}`), count: f.counts.overdue, warn: true },
            { label: "in review", list: f.inReview.map((c) => c.title), count: f.counts.inReview },
            { label: "stale 5d+", list: f.stale.map((c) => `${c.title} · ${c.days}d`), count: f.counts.stale },
            { label: f.failingAutomations.length === 1 ? "automation failing" : "automations failing", list: f.failingAutomations.map((a) => `${a.name} · ${a.failures} failed`), warn: true },
            { label: f.notesChanged.length === 1 ? "note changed" : "notes changed", list: f.notesChanged.map((n) => n.title) },
          ].filter((c) => c.list.length > 0);
          return (
            <div key={f.projectId} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] shadow-elev-1 px-3 py-2.5 min-w-0">
              <button type="button" onClick={() => open(f.projectId)} className={cn("text-sm font-medium hover:text-[var(--accent)] truncate max-w-full text-left rounded", FOCUS_RING)}>
                {f.name}
              </button>
              <div className="flex flex-wrap gap-1.5 mt-1.5">
                {chips.length === 0 && <span className="text-2xs text-[var(--text-tertiary)]">Nothing due, in review or stale.</span>}
                {chips.map((c) => (
                  <Tooltip key={c.label} content={<span className="block max-w-[260px] whitespace-pre-line">{[...c.list, ...((c.count ?? 0) > c.list.length ? [`and ${c.count! - c.list.length} more`] : [])].join("\n")}</span>}>
                    <span
                      tabIndex={0}
                      className={cn(
                        "inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-2xs",
                        c.warn ? "border-[color-mix(in_srgb,var(--warning)_45%,transparent)] text-[var(--text-primary)]" : "border-[var(--border)] text-[var(--text-secondary)]",
                      )}
                    >
                      <span className="font-mono font-semibold">{c.count ?? c.list.length}</span> {c.label}
                    </span>
                  </Tooltip>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ── Pieces ──────────────────────────────────────────────────────────────────
