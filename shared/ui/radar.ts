/**
 * Project-health radar: scoring and geometry shared by the desktop renderer
 * (`src/components/layout/project-overview/radar.tsx`) and mobile
 * (`mobile/src/components/overview/HealthRadar.tsx`). The platforms differ only
 * in palette and drawing primitives, so the six-axis scoring lives here once.
 */

export type RadarAxisKey = "completion" | "momentum" | "focus" | "knowledge" | "flow" | "calm";

export type RadarAxis = { key: string; label: string; short: string; value: number; color: string };

/** The project metrics the six axes are scored from. */
export interface RadarMetrics {
  completionRate: number;
  openCards: { length: number };
  overdueCount: number;
  todayCount: number;
  notes: { length: number };
  pinnedNotes: { length: number };
  recentNotes: { length: number };
  bottleneck: { count: number } | null;
  priorityCounts: { urgent: number; high: number; medium: number; low: number };
  columns: { id: string; type: string }[];
  allCards: { length: number };
  activityByDay: { items: unknown[] }[];
}

const AXES: ReadonlyArray<{ key: RadarAxisKey; label: string; short: string }> = [
  { key: "completion", label: "Completion", short: "Done" },
  { key: "momentum", label: "Momentum", short: "Mome" },
  { key: "focus", label: "Focus", short: "Focus" },
  { key: "knowledge", label: "Knowledge", short: "Know" },
  { key: "flow", label: "Flow", short: "Flow" },
  { key: "calm", label: "Calm", short: "Calm" },
];

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/**
 * Score the six axes (0..1 each). `colorFor` supplies the platform palette
 * (CSS variables on desktop, theme colours on mobile).
 */
export function buildRadarAxes(
  metrics: RadarMetrics,
  colorFor: (key: RadarAxisKey) => string,
): RadarAxis[] {
  const open = Math.max(metrics.openCards.length, 1);
  const total = Math.max(metrics.allCards.length, 1);
  const need = metrics.overdueCount + metrics.todayCount;

  const completion = clamp01(metrics.completionRate / 100);

  // Momentum: recent notes + done share + activity
  const recentRatio = metrics.notes.length ? metrics.recentNotes.length / Math.min(metrics.notes.length, 8) : 0;
  const doneRatio = (total - open) / total;
  const activityRatio = Math.min(metrics.activityByDay.length / 5, 1);
  const momentum = clamp01(recentRatio * 0.35 + doneRatio * 0.4 + activityRatio * 0.25);

  // Focus: how little of the open work is due now or overdue
  const focus = clamp01(1 - need / open);

  // Knowledge: notes volume + pinned health
  const notesVol = Math.min(metrics.notes.length / 12, 1);
  const pinnedHealth = metrics.notes.length ? Math.min(metrics.pinnedNotes.length / 4, 1) * 0.6 + 0.4 : 0;
  const knowledge = clamp01(notesVol * 0.7 + pinnedHealth * 0.3);

  // Flow: bottleneck pressure
  const bottleneckCount = metrics.bottleneck?.count ?? 0;
  const flow = clamp01(1 - bottleneckCount / open);

  // Calm is the inverse of urgent/high load: 1 = low pressure, 0 = swamped.
  const urgentHigh = (metrics.priorityCounts.urgent ?? 0) + (metrics.priorityCounts.high ?? 0);
  const calm = clamp01(1 - urgentHigh / open);

  const values: Record<RadarAxisKey, number> = { completion, momentum, focus, knowledge, flow, calm };
  return AXES.map((axis) => ({ ...axis, value: values[axis.key], color: colorFor(axis.key) }));
}

// ── Geometry ────────────────────────────────────────────────────────────────

export interface RadarGeometry {
  cx: number;
  cy: number;
  radius: number;
}

export function radarAngleFor(i: number, n: number): number {
  return (Math.PI * 2 * i) / n - Math.PI / 2;
}

export function radarPointFor(
  value: number,
  i: number,
  n: number,
  g: RadarGeometry,
): readonly [number, number] {
  const angle = radarAngleFor(i, n);
  const r = g.radius * clamp01(value);
  return [g.cx + Math.cos(angle) * r, g.cy + Math.sin(angle) * r] as const;
}

/** One grid ring as an SVG polygon point string. `level` runs 1..levels. */
export function radarRingPoints(n: number, level: number, levels: number, g: RadarGeometry): string {
  const r = g.radius * (level / levels);
  return Array.from({ length: n }, (_, i) => {
    const angle = radarAngleFor(i, n);
    return `${g.cx + Math.cos(angle) * r},${g.cy + Math.sin(angle) * r}`;
  }).join(" ");
}

export function radarLabelAnchor(angle: number): "start" | "middle" | "end" {
  return Math.cos(angle) > 0.35 ? "start" : Math.cos(angle) < -0.35 ? "end" : "middle";
}

export function radarLabelDy(angle: number): number {
  return Math.sin(angle) > 0.5 ? 4 : Math.sin(angle) < -0.5 ? -6 : 3;
}
