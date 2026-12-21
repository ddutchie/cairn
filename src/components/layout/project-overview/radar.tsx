"use client";

import React from "react";
import { useFontScale } from "@/lib/viz/hooks";
import { InstrumentCard, PanelHeading } from "@/components/ui/panel";
import {
  buildRadarAxes,
  radarAngleFor,
  radarLabelAnchor,
  radarLabelDy,
  radarPointFor,
  radarRingPoints,
  type RadarAxis,
  type RadarAxisKey,
  type RadarMetrics,
} from "../../../../shared/ui/radar";

const RADAR_COLORS: Record<RadarAxisKey, string> = {
  completion: "var(--success)",
  momentum: "var(--accent)",
  focus: "var(--info)",
  knowledge: "var(--node-project)",
  flow: "var(--warning)",
  calm: "var(--success)",
};

export function ProjectHealthRadar({
  axes,
  size = 280,
}: {
  axes: RadarAxis[];
  size?: number;
}) {
  const fontScale = useFontScale();
  const n = axes.length;
  const cx = size / 2;
  const cy = size / 2;
  const radius = size * 0.38;
  const levels = 4;

  const g = { cx, cy, radius };
  const angleFor = (i: number) => radarAngleFor(i, n);
  const pointFor = (value: number, i: number) => radarPointFor(value, i, n, g);

  const polygonPoints = axes.map((ax, i) => pointFor(ax.value, i).join(",")).join(" ");

  // grid rings
  const rings = Array.from({ length: levels }, (_, li) => radarRingPoints(n, li + 1, levels, g));

  return (
    <InstrumentCard>
      <PanelHeading title="Project health" note="Six measures, each scored 0 to 100" />

      <div className="flex flex-col @3xl:flex-row gap-8 items-center @3xl:items-start">
        <div className="w-full max-w-[280px] aspect-square flex-shrink-0 mr-2 pl-2">
          <svg width="100%" height="100%" viewBox={`0 0 ${size} ${size}`} className="overflow-visible block" role="img" aria-label="Project health radar">
          {/* rings */}
          {rings.map((pts, i) => (
            <polygon key={i} points={pts} fill="none" stroke="var(--border)" strokeWidth={i === levels - 1 ? 1.25 : 1} opacity={i === levels - 1 ? 0.9 : 0.5} />
          ))}
          {/* axes */}
          {axes.map((_, i) => {
            const a = angleFor(i);
            const x2 = cx + Math.cos(a) * radius;
            const y2 = cy + Math.sin(a) * radius;
            return <line key={i} x1={cx} y1={cy} x2={x2} y2={y2} stroke="var(--border)" strokeWidth={1} opacity={0.7} />;
          })}
          {/* value polygon */}
          <polygon points={polygonPoints} fill="color-mix(in srgb,var(--accent) 18%, transparent)" stroke="var(--accent)" strokeWidth={2} strokeLinejoin="round" />
          {/* dots */}
          {axes.map((ax, i) => {
            const [x, y] = pointFor(ax.value, i);
            return <circle key={ax.key} cx={x} cy={y} r={3.5} fill="var(--accent)" stroke="var(--surface)" strokeWidth={1.5} />;
          })}
          {/* labels */}
          {axes.map((ax, i) => {
            const a = angleFor(i);
            const r = radius + 18;
            const x = cx + Math.cos(a) * r;
            const y = cy + Math.sin(a) * r;
            const anchor = radarLabelAnchor(a);
            const dy = radarLabelDy(a);
            return (
              <text key={ax.key} x={x} y={y + dy} textAnchor={anchor as never} fontSize={10 * fontScale} fontWeight={600} fill="var(--text-tertiary)" style={{ letterSpacing: "0.04em" }}>
                {ax.short}
                <tspan dx={3} fontSize={8 * fontScale} fill="var(--text-tertiary)" opacity={0.9}>
                  {Math.round(ax.value * 100)}
                </tspan>
              </text>
            );
          })}
          {/* center */}
          <circle cx={cx} cy={cy} r={2} fill="var(--text-tertiary)" opacity={0.6} />
        </svg>
        </div>

        <div className="flex-1 min-w-0 w-full">
          <div className="grid grid-cols-2 @lg:grid-cols-3 @3xl:grid-cols-2 gap-x-6 gap-y-4">
            {axes.map((ax) => (
              <div key={ax.key} className="min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full flex-shrink-0 self-center" style={{ background: ax.color }} aria-hidden="true" />
                  <span className="text-xs text-[var(--text-secondary)] truncate">{ax.label}</span>
                  <span className="ml-auto font-display text-lg leading-none tabular-nums text-[var(--text-primary)]">{Math.round(ax.value * 100)}</span>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-[var(--surface-3)] overflow-hidden">
                  <div className="h-full rounded-full transition-all" style={{ width: `${Math.round(ax.value * 100)}%`, background: ax.color }} />
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs leading-relaxed text-[var(--text-tertiary)] mt-4 max-w-[62ch]">
            Six measures from live project data: completion, momentum, focus, knowledge, flow and calm (the inverse of urgent load). Higher is healthier.
          </p>
        </div>
      </div>
    </InstrumentCard>
  );
}

export function useRadarAxes(metrics: RadarMetrics): RadarAxis[] {
  return buildRadarAxes(metrics, (key) => RADAR_COLORS[key]);
}
