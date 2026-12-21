"use client";

/**
 * Today view: core.
 *
 * Split out of `../today-view.tsx`, which re-exports every part so existing
 * imports keep working.
 */
import { EMPTY_TODAY_MARKS } from "../../../../shared/today/brief";
import type { TodayBrief, TodayHistoryEntry, TodayMarks, TodayRunActivity, TodayState } from "../../../../shared/today/brief";
import { compareTodayBriefs, groupTodayHistory } from "../../../../shared/today/history";
import { TodayRail } from "../today-rail";
import { MiniStack, TODAY_SEEN_EVENT, todaySeenAt } from "../today-stack";
import { automationsClient, todayClient } from "@/lib/ipc/automations";
import { useCairnStore } from "@/store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BriefView, PastView } from "./brief";
import { Empty } from "./primitives";
import { TodaySetup } from "./setup";

/** The Today view: the active workspace's brief. */
export function TodayView() {
  const workspaceId = useCairnStore((s) => s.activeWorkspaceId);
  return (
    <div className="@container flex-1 overflow-y-auto overflow-x-hidden">
      <div className="max-w-[1240px] mx-auto w-full px-4 pt-4 md:px-7 md:pt-6 pb-8">
        {workspaceId ? <TodayPanel key={workspaceId} workspaceId={workspaceId} /> : <Empty>Open a workspace to see Today.</Empty>}
      </div>
    </div>
  );
}

function TodayPanel({ workspaceId }: { workspaceId: string }) {
  const [state, setState] = useState<TodayState | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A run's last brief save failed: the brief on screen may be older than what the run found.
  const [saveError, setSaveError] = useState<string | null>(null);
  const [liveTool, setLiveTool] = useState<TodayRunActivity | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await todayClient.get(workspaceId);
      setState(next);
      // The main process knows what a run is doing, so a view opened mid-run (or reopened) shows it too.
      setLiveTool((cur) => (next.running ? next.activity ?? cur : null));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [workspaceId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the brief from the main process on open
  useEffect(() => { void refresh(); }, [refresh]);

  // Each brief tool call saves the brief: reload so items arrive as the run finds them.
  // A finished update can also change the saved days (sample days added or removed), so the rail reloads too.
  const [historyTick, setHistoryTick] = useState(0);
  useEffect(() => todayClient.onUpdated((ev) => {
    if (ev.workspaceId !== workspaceId) return;
    setSaveError(ev.saveError ? `Couldn't save the brief: ${ev.saveError}` : null);
    // A gathering save carries its brief: show it as is. The finished brief reloads everything.
    const gathering = ev.status === "gathering" ? ev.brief : undefined;
    if (gathering) setState((s) => (s ? { ...s, brief: gathering, running: true } : s));
    else void refresh();
    if (ev.status === "ready") setHistoryTick((n) => n + 1);
  }), [workspaceId, refresh]);

  // Live progress: which tool the run is on, and a refetch when it ends.
  useEffect(() => {
    if (!state?.automationId) return;
    const id = state.automationId;
    return automationsClient.onRunEvent((ev) => {
      if (ev.automationId !== id) return;
      if (ev.event === "started") { setLiveTool({ tool: null }); setState((s) => (s ? { ...s, running: true } : s)); }
      if (ev.event === "tool" && ev.status === "start" && ev.tool) setLiveTool({ tool: ev.tool, label: ev.label, args: ev.args });
      if (ev.event === "finished") {
        setLiveTool(null);
        // The run row is closed just after `finished` is sent.
        window.setTimeout(() => void refresh(), 600);
      }
    });
  }, [state?.automationId, refresh]);

  // Fallback while a run is in flight (e.g. a scheduled run started before this view opened).
  useEffect(() => {
    if (!state?.running) return;
    const t = window.setInterval(() => void refresh(), 8000);
    return () => window.clearInterval(t);
  }, [state?.running, refresh]);

  // History: the saved days for the rail, and the version open read-only (null = the live brief).
  const [history, setHistory] = useState<TodayHistoryEntry[]>([]);
  const [viewing, setViewing] = useState<{ key: string; brief: TodayBrief; marks: TodayMarks } | null>(null);
  const [peek, setPeek] = useState(false);
  const liveDate = state?.brief?.date ?? null;
  // Reload once a run finishes (a ready brief has a new generatedAt); the gathering saves in between don't add days.
  const liveReadyAt = state?.brief?.status === "ready" ? state.brief.generatedAt : null;
  useEffect(() => {
    let alive = true;
    todayClient.history(workspaceId).then((h) => { if (alive) setHistory(h); }).catch(() => { /* no rail */ });
    return () => { alive = false; };
  }, [workspaceId, liveReadyAt, historyTick]);
  const days = useMemo(() => groupTodayHistory(history), [history]);
  // Newest first; ← steps back through every saved version, → forward to the live brief.
  const order = useMemo(() => days.flatMap((d) => [d.latest, ...d.versions].map((e) => e.key)), [days]);

  // Only the latest pick lands: a slow snapshot can't reopen a day after you've moved on.
  const selectSeq = useRef(0);
  const select = useCallback(async (key: string | null) => {
    const seq = ++selectSeq.current;
    if (key === null || key === liveDate) { setViewing(null); return; }
    const snap = await todayClient.snapshot(workspaceId, key).catch(() => null);
    if (seq !== selectSeq.current) return;
    if (snap) setViewing({ key, ...snap });
    else setHistory((h) => h.filter((e) => e.key !== key)); // pruned since the list was read
  }, [workspaceId, liveDate]);

  useEffect(() => {
    if (order.length < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const t = e.target as HTMLElement | null;
      // Keys that belong to a field or a widget stay there (chat composer, menus, lists, tabs, sliders).
      if (t?.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [role='menu'], [role='listbox'], [role='tablist'], [role='slider'], [role='grid'], [role='tree']")) return;
      const at = viewing ? Math.max(0, order.indexOf(viewing.key)) : 0;
      if (e.key === "Escape" && viewing) void select(null);
      else if (e.key === "ArrowLeft" && at < order.length - 1) void select(order[at + 1]);
      else if (e.key === "ArrowRight" && at > 0) void select(order[at - 1]);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [order, viewing, select]);

  const comparison = useMemo(
    () => (viewing ? compareTodayBriefs(viewing.brief, viewing.marks, state?.brief ?? null, state?.marks ?? EMPTY_TODAY_MARKS) : null),
    [viewing, state?.brief, state?.marks],
  );

  // `rebuild` looks back the full window instead of only since the last run.
  const run = async (rebuild = false) => {
    selectSeq.current++; // a day still loading from the rail doesn't reopen over the refresh
    setViewing(null);
    setState((s) => (s ? { ...s, running: true } : s));
    setLiveTool({ tool: null });
    try { await todayClient.run(workspaceId, rebuild); } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    void refresh();
  };

  if (!state) {
    return <div className="flex justify-center py-16">{error ? <p className="text-sm text-[var(--danger)]">{error}</p> : <MiniStack size={28} busy label="Loading Today" />}</div>;
  }

  if (!state.enabled) {
    return (
      <TodaySetup
        state={state}
        onEnable={async (time, weekdaysOnly, runNow) => {
          const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
          setState(await todayClient.enable({ workspaceId, time, weekdaysOnly, timezone: tz }));
          if (runNow) await run();
        }}
      />
    );
  }

  const viewingDay = viewing ? days.find((d) => d.date === viewing.brief.date) : undefined;
  // Where the shown brief sits among the saved versions (0 = the live one), and how many are behind it.
  const stackIndex = viewing ? Math.max(0, order.indexOf(viewing.key)) : 0;
  const stack = order.length >= 2 ? { index: stackIndex, behind: Math.min(3, order.length - 1 - stackIndex) } : null;
  const past: PastView | null = viewing && comparison ? {
    key: viewing.key,
    comparison,
    hasLive: !!state.brief,
    versions: viewingDay ? [viewingDay.latest, ...viewingDay.versions] : [],
    onPick: (key) => void select(key),
    onBack: () => void select(null),
  } : null;
  const view = (
    <BriefView
      state={viewing ? { ...state, brief: viewing.brief, marks: viewing.marks, running: false, activity: null, lastError: null } : state}
      workspaceId={workspaceId}
      liveTool={viewing ? null : liveTool}
      error={viewing ? null : (error ?? saveError)}
      past={past}
      peek={peek}
      stack={stack}
      onRun={run}
      onSchedule={async (time, weekdaysOnly) => {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        setState(await todayClient.enable({ workspaceId, time, weekdaysOnly, timezone: tz }));
      }}
      onSettings={async (settings) => setState(await todayClient.settings(workspaceId, settings))}
      onDisable={async () => setState(await todayClient.disable(workspaceId))}
      onExport={() => todayClient.export(workspaceId)}
    />
  );
  // The rail appears once there's something to look back at. The brief keeps the same place in the
  // tree either way, so the rail arriving doesn't remount it (and drop its dialogs and animation).
  return (
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1">{view}</div>
      {order.length >= 2 && <TodayRail days={days} liveDate={liveDate} selectedKey={viewing?.key ?? null} onSelect={(k) => void select(k)} onPeek={setPeek} />}
    </div>
  );
}

/**
 * What the sidebar shows for Today: whether it's on, whether a run is
 * gathering, and whether the latest brief hasn't been opened yet.
 */
export function useTodayBadge(workspaceId: string | null) {
  const [badge, setBadge] = useState<{ enabled: boolean; running: boolean; unseen: boolean; automationId: string | null }>(
    { enabled: false, running: false, unseen: false, automationId: null },
  );
  const load = useCallback(async () => {
    if (!workspaceId) return;
    try {
      const st = await todayClient.get(workspaceId);
      const gen = st.brief?.status === "ready" ? st.brief.generatedAt : undefined;
      setBadge({ enabled: st.enabled, running: st.running, unseen: !!gen && todaySeenAt(workspaceId) !== gen, automationId: st.automationId });
    } catch { /* off-Electron or no workspace: no badge */ }
  }, [workspaceId]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the badge from the main process
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const onSeen = () => void load();
    window.addEventListener(TODAY_SEEN_EVENT, onSeen);
    const offRun = automationsClient.onRunEvent((ev) => {
      if (!badge.automationId || ev.automationId !== badge.automationId) return;
      if (ev.event === "started") setBadge((b) => ({ ...b, running: true }));
      if (ev.event === "finished") window.setTimeout(() => void load(), 600);
    });
    // Only the finish changes the badge; the gathering updates in between don't.
    const offUpdate = todayClient.onUpdated((ev) => { if (ev.workspaceId === workspaceId && ev.status === "ready") void load(); });
    return () => { window.removeEventListener(TODAY_SEEN_EVENT, onSeen); offRun(); offUpdate(); };
  }, [load, badge.automationId, workspaceId]);
  return badge;
}

