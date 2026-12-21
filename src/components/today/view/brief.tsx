"use client";

/**
 * Today view: brief.
 *
 * Split out of `../today-view.tsx`, which re-exports every part so existing
 * imports keep working.
 */
import { TODAY_NEED_SHOWN } from "../../../../shared/today/brief-edit";
import { dayBlocks, formatClock, linkedDraftIds, localDate } from "../../../../shared/today/brief";
import type { TodayHistoryEntry, TodayRunActivity, TodaySettings as TodaySettingsValue, TodayState } from "../../../../shared/today/brief";
import type { TodayComparison } from "../../../../shared/today/history";
import { TodayActPanel } from "../today-act-panel";
import type { TodayActTarget } from "../today-act-panel";
import { TodayNudges } from "../today-nudges";
import { TodayPastBanner } from "../today-rail";
import { CairnStack, MiniStack, markTodaySeen, todaySeenAt } from "../today-stack";
import { connectorForTool, useCommunityConnectorMap } from "@/components/chat/chat-panel/connector-context";
import { Button } from "@/components/ui/button";
import { slabGrey } from "@/components/ui/iso-stack";
import { humanizedRunStep } from "@/lib/humanize-tool";
import { cn, formatRelative } from "@/lib/utils";
import { useNow } from "@/lib/viz/hooks";
import { useCairnStore } from "@/store";
import { RefreshCw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { DraftCard, FyiRow, NeedCard } from "./cards";
import { DayStrip } from "./day-strip";
import { ProjectNames, useMarks } from "./marks";
import { Empty, Lane, LaneBox, LegendRow, RunNote, SourceChip } from "./primitives";
import { ProjectsSection, TodaySettings } from "./settings";

export interface PastView {
  key: string;
  comparison: TodayComparison;
  hasLive: boolean;
  versions: TodayHistoryEntry[];
  onPick: (key: string) => void;
  onBack: () => void;
}

/**
 * What the sidebar shows for Today: whether it's on, whether a run is
 * gathering, and whether the latest brief hasn't been opened yet.
 */

export function BriefView({ state, workspaceId, liveTool, error, past, peek, stack, onRun, onSchedule, onSettings, onDisable, onExport }: {
  state: TodayState;
  workspaceId: string;
  liveTool: TodayRunActivity | null;
  error: string | null;
  /** Set when this is a saved brief opened from the rail: read-only, with a banner instead of the controls. */
  past: PastView | null;
  /** The rail is hovered: the stack of earlier briefs fans out a little. */
  peek: boolean;
  /** With saved history: where this brief sits (0 = live) and how many earlier ones are stacked behind it. */
  stack: { index: number; behind: number } | null;
  onRun: (rebuild?: boolean) => void;
  onSchedule: (time: string, weekdaysOnly: boolean) => Promise<void>;
  onSettings: (settings: TodaySettingsValue) => Promise<void>;
  onDisable: () => Promise<void>;
  onExport: () => Promise<{ filePath: string } | null>;
}) {
  const brief = state.brief;
  const projectNames = useMemo(() => new Map(state.projects.map((p) => [p.id, p.name])), [state.projects]);
  const activeProjectId = useCairnStore((s) => s.activeProjectId);
  const gathering = state.running && brief?.status === "gathering";
  const readOnly = !!past;
  // Changing day moves the card: an earlier brief rises from the stack, a newer one drops in from the front.
  const cardRef = useRef<HTMLDivElement>(null);
  const shownIndex = stack?.index ?? 0;
  const lastIndex = useRef(shownIndex);
  useEffect(() => {
    const from = lastIndex.current;
    lastIndex.current = shownIndex;
    const el = cardRef.current;
    if (from === shownIndex || !el || typeof el.animate !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const older = shownIndex > from;
    el.animate(
      older
        ? [{ transform: "translateY(-22px) scale(0.955)", opacity: 0.35 }, { transform: "none", opacity: 1 }]
        : [{ transform: "translateY(18px) scale(1.012)", opacity: 0 }, { transform: "none", opacity: 1 }],
      { duration: 340, easing: "cubic-bezier(.2,.8,.2,1)" },
    );
  }, [shownIndex]);
  const connectors = useCommunityConnectorMap();
  const runStep = (tool: string, args?: Record<string, unknown>, label?: string) => {
    const c = connectorForTool(tool, connectors);
    return humanizedRunStep(tool, args, c?.label || c?.name, label);
  };
  const { ids: marked, toggle, set: setDismissed, edits, setEdit } = useMarks(workspaceId, brief?.date, state.marks, readOnly);
  // Looking back, what's been resolved since reads as done too.
  const resolved = past?.comparison.resolved;
  const dismissed = useMemo(() => (resolved ? new Set([...marked, ...resolved]) : marked), [marked, resolved]);
  // The item open in the act panel; `doneId` is what "done" marks in Today.
  const [act, setAct] = useState<(TodayActTarget & { doneId: string }) | null>(null);
  // A brief the user hasn't opened yet stacks itself in once, then counts as seen.
  // Captured once per mount: a brief that lands while the view is open differs from it too.
  const [seenAtMount] = useState(() => todaySeenAt(workspaceId));
  const unseen = !readOnly && !!brief && brief.status === "ready" && seenAtMount !== brief.generatedAt;
  useEffect(() => { if (!readOnly && brief?.status === "ready") markTodaySeen(workspaceId, brief.generatedAt); }, [workspaceId, brief, readOnly]);
  const [flash, setFlash] = useState<Lane | "day" | null>(null);
  const [showAllDrafts, setShowAllDrafts] = useState(false);
  const [showAllNeed, setShowAllNeed] = useState(false);
  const nowMs = useNow(60_000);
  const jump = (lane: Lane | "day") => {
    const el = document.getElementById(`today-lane-${lane === "focus" ? "need" : lane}`);
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
    setFlash(lane);
    window.setTimeout(() => setFlash(null), 1100);
  };

  const now = new Date(nowMs);
  const isToday = brief ? brief.date === localDate(now) : false;
  // A brief from an earlier day has no "now": nothing in it reads as past.
  const nowMin = isToday ? now.getHours() * 60 + now.getMinutes() : 0;
  const events = brief?.events;
  const day = useMemo(() => dayBlocks(events ?? [], nowMin), [events, nowMin]);

  const header = (
    <div className="flex flex-wrap items-center gap-2 mt-5">
      <Button variant="accent" size="sm" onClick={() => onRun()} disabled={state.running}>
        {state.running ? <MiniStack size={13} busy /> : <RefreshCw size={12} />} {state.running ? "Gathering" : brief ? "Refresh" : "Run now"}
      </Button>
      <TodaySettings state={state} onSchedule={onSchedule} onSettings={onSettings} onDisable={onDisable} onExport={onExport} onRebuild={() => onRun(true)} />
      {brief?.note && !state.running && <RunNote note={brief.note} at={brief.generatedAt} />}
      <span className="text-2xs text-[var(--text-tertiary)] ml-1">
        {state.running ? (liveTool?.tool ? runStep(liveTool.tool, liveTool.args, liveTool.label) : "Starting the run") : (
          <>
            {brief ? `Updated ${formatRelative(brief.generatedAt)}` : "Not run yet"}
            {state.nextRunAt ? ` · next run ${new Date(state.nextRunAt).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : ""}
          </>
        )}
      </span>
    </div>
  );

  if (!brief) {
    return (
      <div className="max-w-[640px] mx-auto py-12">
        <CairnStack counts={{ need: 0, prep: 0, fyi: 0 }} muted={!state.running} busy={state.running} className="mb-6" />
        <h2 className="text-lg font-semibold">{state.running ? "Writing your first brief" : "No brief yet"}</h2>
        <p className="text-sm text-[var(--text-secondary)] mt-2">
          {state.running ? "Cairn is reading your boards and connected apps. Items appear here as it finds them." : "Today is on. Run it now or wait for the next scheduled run."}
        </p>
        {(state.lastError || error) && <p className="text-xs text-[var(--danger)] mt-3">{error ?? state.lastError}</p>}
        {header}
      </div>
    );
  }

  const needYou = brief.needYou;
  const focus = needYou.find((n) => n.id === brief.focusId) ?? needYou[0];
  // The lane is in priority order; past the first few it folds. The focus item always shows.
  const shownNeed = showAllNeed ? needYou : needYou.filter((n, i) => i < TODAY_NEED_SHOWN || n.id === focus?.id);
  const foldedNeed = needYou.length - shownNeed.length;
  const openNeed = needYou.filter((n) => !dismissed.has(n.id));
  const linked = linkedDraftIds(brief);
  // Drafts as the user left them: an edit replaces Cairn's text everywhere it's used.
  const prepared = brief.prepared.map((p) => (edits[p.id] !== undefined ? { ...p, draft: edits[p.id] } : p));
  // Drafts that answer a decision sit on its choices, so the lane lists only the rest.
  const lanePrepared = showAllDrafts ? prepared : prepared.filter((p) => !linked.has(p.id));
  const openPrep = lanePrepared.filter((p) => !dismissed.has(p.id)).length;
  const draftFor = (id?: string) => prepared.find((p) => p.id === id);
  const original = (id: string) => brief.prepared.find((p) => p.id === id)?.draft ?? "";
  const best = day.blocks.find((b) => b.best);
  const bestLabel = best ? `${formatClock(best.start)}–${formatClock(best.end)}` : null;
  const d = new Date(brief.generatedAt);
  const hasDay = brief.events.length > 0;

  return (
    <ProjectNames.Provider value={projectNames}>
    <div className="pb-6">
      {past && (
        <TodayPastBanner
          date={brief.date}
          generatedAt={brief.generatedAt}
          versions={past.versions}
          selectedKey={past.key}
          comparison={past.comparison}
          hasLive={past.hasLive}
          onPick={past.onPick}
          onBack={past.onBack}
        />
      )}
      {/* The brief is the front card; one edge shows above it for each earlier brief (up to three). */}
      <div className={cn("relative isolate", stack && "pt-7")}>
      {stack && [0, 1, 2].map((i) => (
        <div
          key={i}
          aria-hidden
          className="absolute inset-x-0 bottom-0 top-7 -z-10 origin-top rounded-2xl border border-[var(--border-subtle)] pointer-events-none transition-[transform,opacity] duration-300 ease-out"
          style={{
            background: "color-mix(in srgb, var(--surface) 40%, var(--background))",
            opacity: i < stack.behind ? [0.95, 0.65, 0.4][i] : 0,
            transform: `translateY(${(peek ? [-11, -20, -27] : [-7, -13, -18])[i]}px) scale(${[0.975, 0.95, 0.925][i]})`,
          }}
        />
      ))}
      <div
        ref={cardRef}
        className={cn(
          "grid gap-8 items-end grid-cols-1 @3xl:grid-cols-[minmax(0,1fr)_auto]",
          stack
            ? "rounded-2xl border border-[var(--border-subtle)] shadow-elev-1 px-5 pt-4 pb-5"
            : "pb-5 border-b border-[var(--border-subtle)]",
        )}
        style={stack ? { background: "color-mix(in srgb, var(--surface) 60%, var(--background))" } : undefined}
      >
        <div className="min-w-0">
          <div className="text-xs text-[var(--text-tertiary)]">
            {d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" })}
            {isToday && !past && ` · ${formatClock(nowMin)}`}
            {!isToday && !past && <span className="text-[var(--warning)] font-sans"> · from an earlier day</span>}
            {past && ` · ${formatClock(d.getHours() * 60 + d.getMinutes())}`}
          </div>
          <h2 className="font-display text-4xl leading-[1.08] mt-3 mb-2.5 max-w-[26ch] text-balance font-normal tracking-tight">
            {gathering ? "Gathering your brief" : brief.headline}
          </h2>
          <p className="text-base text-[var(--text-secondary)] leading-relaxed max-w-[62ch] text-pretty">
            {gathering
              ? "Items arrive as Cairn finds them, and the headline comes last."
              : brief.lede}
          </p>
          {(state.lastError || error) && <p className="text-xs text-[var(--danger)] mt-2">Last run: {error ?? state.lastError}</p>}
          {!past && header}
        </div>
        <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
          <CairnStack
            key={brief.generatedAt}
            counts={{ need: openNeed.length, prep: openPrep, fyi: brief.fyi.length }}
            onPick={jump}
            busy={state.running}
            drop={unseen}
          />
          <div className="flex flex-col text-xs min-w-0">
            {focus && <LegendRow n={1} label="Focus" hint={focus.title} accent onClick={() => jump("focus")} />}
            <LegendRow n={openNeed.length} label="Need you" onClick={() => jump("need")} />
            <LegendRow n={openPrep} label="Prepared for you" onClick={() => jump("prep")} />
            <LegendRow n={brief.fyi.length} label="Moving without you" onClick={() => jump("fyi")} />
          </div>
        </div>
      </div>
      </div>

      {hasDay && (
        <DayStrip
          day={day}
          nowMin={isToday ? nowMin : null}
          focusTitle={focus && !dismissed.has(focus.id) ? focus.title : undefined}
          flash={flash === "day"}
        />
      )}

      <div className="grid gap-x-8 gap-y-8 mt-9 items-start grid-cols-1 @4xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <LaneBox id="need" title="Need you" count={openNeed.length} tone={slabGrey(2)} flash={flash === "need" || flash === "focus"}>
          {needYou.length === 0 && !(state.nudges?.length) && <Empty>Nothing is waiting on you.</Empty>}
          {!readOnly && <TodayNudges nudges={state.nudges ?? []} workspaceId={workspaceId} />}
          {shownNeed.map((n) => (
            <NeedCard
              key={n.id}
              item={n}
              focus={n.id === focus?.id}
              done={dismissed.has(n.id)}
              draftFor={draftFor}
              onToggle={() => toggle(n.id)}
              onAct={(t) => { if (!readOnly) setAct({ ...t, doneId: n.id }); }}
              edited={(id) => edits[id] !== undefined}
              onEdit={setEdit}
              original={original}
            />
          ))}
          {(foldedNeed > 0 || showAllNeed) && needYou.length > TODAY_NEED_SHOWN && (
            <button type="button" className="text-2xs text-[var(--accent)] hover:underline px-1 pt-0.5 self-start" onClick={() => setShowAllNeed((v) => !v)}>
              {showAllNeed ? "Show fewer" : `Show ${foldedNeed} more`}
            </button>
          )}
        </LaneBox>
        <div className="space-y-8 min-w-0">
        <LaneBox id="prep" title="Prepared for you" count={openPrep} tone={slabGrey(1)} note="Nothing sent" flash={flash === "prep"}>
          {lanePrepared.length === 0 && (
            <Empty>{linked.size ? "Every draft answers a decision, so each one sits on that decision's choices." : "No drafts this time."}</Empty>
          )}
          {lanePrepared.map((p) => (
            <DraftCard
              key={p.id}
              item={p}
              done={dismissed.has(p.id)}
              onDismiss={() => toggle(p.id)}
              onAct={(t) => { if (!readOnly) setAct({ ...t, doneId: p.id }); }}
              slot={p.kind !== "reply" ? bestLabel : null}
              edited={edits[p.id] !== undefined}
              onEdit={(text) => setEdit(p.id, text === original(p.id) ? null : text)}
            />
          ))}
          {linked.size > 0 && (
            <p className="text-2xs text-[var(--text-tertiary)] leading-relaxed px-1 pt-0.5">
              {showAllDrafts
                ? "Showing every draft, including the ones on decisions. "
                : "Replies that answer a decision sit on that decision's choices, so they aren't listed twice. "}
              <button type="button" className="text-[var(--accent)] hover:underline" onClick={() => setShowAllDrafts((v) => !v)}>
                {showAllDrafts ? "Hide them" : `Show all ${brief.prepared.length} drafts`}
              </button>
            </p>
          )}
        </LaneBox>
        <LaneBox id="fyi" title="Moving without you" count={brief.fyi.length} tone={slabGrey(0)} flash={flash === "fyi"}>
          {brief.fyi.length === 0 && <Empty>Quiet.</Empty>}
          {brief.fyi.map((f) => <FyiRow key={f.id} item={f} />)}
        </LaneBox>
        </div>
      </div>

      {/* Project facts are worked out now, so they don't belong to an earlier brief. */}
      {!past && <ProjectsSection facts={state.facts} />}

      <div className="mt-6 flex flex-wrap items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-[var(--border-subtle)] text-xs">
        <span className="text-2xs text-[var(--text-tertiary)] mr-1">Built from</span>
        {brief.sources.length === 0 && <SourceChip name="Board and notes" ok />}
        {brief.sources.map((s) => (
          <SourceChip key={s.name} name={`${s.name}${typeof s.items === "number" ? ` · ${s.items}` : ""}`} ok={s.status === "ok"} warn={s.status === "error"} hint={s.note} />
        ))}
        {brief.gap && <p className="basis-full text-2xs text-[var(--text-tertiary)] mt-1">{brief.gap}</p>}
      </div>

      {act && (
        <TodayActPanel
          key={`${act.key}-${act.answer ?? ""}`}
          workspaceId={workspaceId}
          projectId={act.projectId ?? activeProjectId ?? undefined}
          date={brief.date}
          target={act}
          done={dismissed.has(act.doneId)}
          cairnDraft={act.draft ? original(act.draft.id) : undefined}
          onSaveDraft={(id, text) => setEdit(id, text === null || text === original(id) ? null : text)}
          onDone={() => setDismissed(act.doneId, true)}
          onUndoDone={() => setDismissed(act.doneId, false)}
          onClose={() => setAct(null)}
        />
      )}
    </div>
    </ProjectNames.Provider>
  );
}

/** The run's closing message (what it did, what failed), behind a button so the brief stays one page. */
