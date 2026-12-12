"use client";

/**
 * The Today stack, drawn like the app icon: square slabs seen from above at an
 * angle (`IsoStack`, the same slabs as onboarding and the iPhone app), the
 * accent slab with the sparkle on top.
 *
 * - `CairnStack`: the Today header. Each lane's slab is thicker the more items
 *   it has; click one to jump to that lane.
 * - `MiniStack`: the same mark at 12–28px (the Today tab, the Automations row,
 *   the Refresh button while a run is gathering).
 *
 * Motion (`globals.css`, off under prefers-reduced-motion): `busy` bobs the
 * top slab and sweeps a light over it; `drop` stacks the slabs bottom-up once,
 * used when a brief the user hasn't seen arrives.
 */

import { IsoStack, slabGrey, sparklePath, type IsoSlab } from "@/components/ui/iso-stack";
import type { Slab } from "@cairn/shared/ui/slabs";

export type StackLane = "focus" | "need" | "prep" | "fyi";

/** Lanes bottom-up, each on the grey for its place in the pile. */
const LANES: Exclude<StackLane, "focus">[] = ["fyi", "prep", "need"];

/** The icon's sparkle, upright on the top face. */
const sparkle = (g: Slab) => (
  <path d={sparklePath(g.cx, g.cy, Math.min(g.w * 0.17, g.h * 0.32))} fill="color-mix(in srgb, white 92%, transparent)" />
);

/** The Today header: slabs weighted by lane count, focus on top. */
export function CairnStack({ counts, onPick, muted, busy, drop, className }: {
  counts: { need: number; prep: number; fyi: number };
  onPick?: (lane: StackLane) => void;
  /** Grey top block (no brief yet). */
  muted?: boolean;
  busy?: boolean;
  drop?: boolean;
  className?: string;
}) {
  // An empty lane stays a thin slab so the silhouette never breaks.
  const depth = (n: number) => 9 + Math.min(n, 6) * 2.6;
  const pick = (lane: StackLane) => (onPick ? () => onPick(lane) : undefined);
  return (
    <IsoStack
      slabs={[
        ...LANES.map((lane, i): IsoSlab => ({ id: lane, fill: slabGrey(i), depth: depth(counts[lane]), onClick: pick(lane) })),
        { id: "focus", fill: muted ? slabGrey(3) : "var(--accent)", depth: 17, onClick: pick("focus"), glyph: sparkle },
      ]}
      width={124}
      layout={{ taper: 22 }}
      outline={1.25}
      busy={busy}
      drop={drop}
      className={className}
    />
  );
}

/**
 * The mark at icon size. Three slabs; `dot` marks a brief the user hasn't
 * opened, `busy` animates while a run is gathering.
 */
export function MiniStack({ size = 16, dot, busy, muted, label, className }: {
  size?: number;
  dot?: boolean;
  busy?: boolean;
  muted?: boolean;
  label?: string;
  className?: string;
}) {
  return (
    <IsoStack
      slabs={[
        { id: "fyi", fill: slabGrey(0) },
        { id: "prep", fill: slabGrey(2) },
        { id: "focus", fill: muted ? slabGrey(4) : "var(--accent)", glyph: size >= 24 ? sparkle : undefined },
      ]}
      width={size}
      // Chunkier slabs than the big stacks, so the mark still reads at 12px.
      layout={{ base: 168, taper: 34, depth: 30 }}
      outline={Math.max(0.5, size / 28)}
      dot={dot}
      busy={busy}
      label={label}
      className={className}
    />
  );
}

// ── Seen state: drives the tab dot and the one-time drop-in ────────────────

const SEEN_KEY = (projectId: string) => `today:seen:${projectId}`;
export const TODAY_SEEN_EVENT = "cairn:today-seen";

export function todaySeenAt(projectId: string): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(SEEN_KEY(projectId));
}

export function markTodaySeen(projectId: string, generatedAt: string): void {
  if (todaySeenAt(projectId) === generatedAt) return;
  localStorage.setItem(SEEN_KEY(projectId), generatedAt);
  window.dispatchEvent(new CustomEvent(TODAY_SEEN_EVENT, { detail: { projectId } }));
}
