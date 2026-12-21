"use client";

/**
 * Today view: day strip.
 *
 * Split out of `../today-view.tsx`, which re-exports every part so existing
 * imports keep working.
 */
import { attendeeLabel, formatClock, formatMinutes } from "../../../../shared/today/brief";
import type { TodayDay } from "../../../../shared/today/brief";
import { FOCUS_RING } from "@/components/ui/button";
import { PanelHeading, SURFACE } from "@/components/ui/panel";
import { Tooltip } from "@/components/ui/tooltip";
import { layoutDayLanes } from "@/lib/today-lanes";
import { cn } from "@/lib/utils";
import { useContainerDims, useFontScale } from "@/lib/viz/hooks";
import { useRef, useState } from "react";
import { DayTag, openUrl } from "./primitives";

const DAY_START = 7 * 60;

const DAY_END = 19 * 60;

const dayPct = (m: number) => ((Math.max(DAY_START, Math.min(DAY_END, m)) - DAY_START) / (DAY_END - DAY_START)) * 100;

const freeFill = (best?: boolean) => `color-mix(in srgb, var(--accent) ${best ? 38 : 22}%, var(--surface))`;

let measureCtx: CanvasRenderingContext2D | null = null;
/** Width of `text` in px at the strip's label size, so a label only goes inside a block it fits. */

function labelWidth(text: string, px: number): number {
  if (typeof document === "undefined") return Infinity;
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return Infinity;
  measureCtx.font = `${px}px ${getComputedStyle(document.body).fontFamily}`;
  return measureCtx.measureText(text).width;
}

/**
 * The working day with free time as the point: free blocks in the accent
 * (the best one stronger), meetings in stone, the past dimmed. Labels go
 * inside a block only when they fit; the tooltip and the agenda list below
 * carry everything else.
 */

export function DayStrip({ day, nowMin, focusTitle, flash }: { day: TodayDay; nowMin: number | null; focusTitle?: string; flash?: boolean }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const { width } = useContainerDims(trackRef);
  const labelPx = 9 * useFontScale();
  const best = day.blocks.find((b) => b.best);
  const ticks = Array.from({ length: 7 }, (_, i) => DAY_START + i * 120);
  const showNow = nowMin !== null && nowMin > DAY_START && nowMin < DAY_END;
  const visible = day.blocks.filter((b) => b.end > DAY_START && b.start < DAY_END);
  // Overlapping meetings go on rows under each other so a clash shows.
  const lanes = layoutDayLanes(visible);
  const ROW_PX = 28;
  const ROW_GAP_PX = 3;
  const trackPx = lanes.lanes * ROW_PX + (lanes.lanes - 1) * ROW_GAP_PX;
  const agenda = day.blocks.filter((b) => !(b.kind === "free" && b.past));
  const agendaClashes = layoutDayLanes(agenda).clashes;
  const [listOpen, setListOpen] = useState(false);

  return (
    <section id="today-lane-day" className="mt-8">
      <div
        className={cn(
          SURFACE,
          "rounded-2xl p-4 md:p-[18px] transition-[outline]",
          flash && "outline outline-2 outline-offset-2 outline-[color-mix(in_srgb,var(--accent)_60%,transparent)]",
        )}
      >
        <PanelHeading title="Your day" note="07:00–19:00, hover a block for details" />
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 mb-3">
          <span className="text-base font-semibold">{formatMinutes(day.freeLeft)} free</span>
          <span className="text-xs text-[var(--text-tertiary)]">
            {nowMin !== null ? "left today" : "in the day"}, in {day.freeBlocksLeft} {day.freeBlocksLeft === 1 ? "block" : "blocks"}
          </span>
          <span className="text-xs text-[var(--text-tertiary)]">
            {day.meetingsLeft === 0 ? "No meetings left" : `${day.meetingsLeft} ${day.meetingsLeft === 1 ? "meeting" : "meetings"} left`}
            {day.nextMeeting ? `, next ${day.nextMeeting.title} at ${day.nextMeeting.start}` : ""}
          </span>
          {lanes.clashCount > 0 && (
            <span className="text-xs text-[var(--danger)]">
              {lanes.clashCount} meetings overlap
            </span>
          )}
          {best && (
            <span className="ml-auto text-xs text-[var(--text-secondary)] min-w-0 truncate">
              Best slot for focus: <b className="font-medium text-[var(--text-primary)]">{formatClock(best.start)}–{formatClock(best.end)}</b>
              {focusTitle && <> · fits &ldquo;{focusTitle}&rdquo;</>}
            </span>
          )}
        </div>

        <div className="relative h-3.5 mb-1">
          {ticks.map((t) => (
            <span key={t} className="absolute -translate-x-1/2 font-mono text-2xs text-[var(--text-tertiary)]" style={{ left: `${dayPct(t)}%` }}>
              {String(t / 60).padStart(2, "0")}
            </span>
          ))}
        </div>
        <div ref={trackRef} className="relative transition-[height]" style={{ height: trackPx }}>
          {ticks.map((t) => (
            <i key={t} className="absolute top-0 bottom-0 w-px bg-[var(--border-subtle)] pointer-events-none" style={{ left: `${dayPct(t)}%` }} />
          ))}
          {visible.map((b, bi) => {
            const left = dayPct(b.start);
            const w = dayPct(b.end) - left;
            const mins = b.end - b.start;
            const free = b.kind === "free";
            const label = free ? (b.past ? "" : `Free ${formatMinutes(mins)}`) : b.event?.title ?? "";
            const fits = !!label && labelWidth(label, labelPx) + 14 <= (w / 100) * width - 2;
            const title = free ? (b.past ? "Free time (past)" : b.best ? "Free · best slot for focus" : "Free") : b.event?.title;
            const clashWith = lanes.clashes[bi].map((ci) => visible[ci].event?.title).filter(Boolean);
            const clash = clashWith.length > 0 ? `Overlaps ${clashWith.join(", ")}` : undefined;
            const sub = [`${formatClock(b.start)}–${formatClock(b.end)}`, formatMinutes(mins), clash, b.event?.location, b.event?.note, b.event ? attendeeLabel(b.event) : undefined].filter(Boolean).join(" · ");
            return (
              <Tooltip
                key={`${b.kind}-${b.start}-${b.event?.id ?? bi}`}
                content={<span className="block max-w-[260px]"><b className="block font-semibold">{title}</b>{sub}</span>}
              >
                <button
                  type="button"
                  onClick={() => openUrl(b.event?.url)}
                  aria-label={`${title}, ${sub}`}
                  className={cn(
                    "absolute rounded flex items-center px-[7px] text-2xs whitespace-nowrap overflow-hidden text-[var(--text-primary)] hover:brightness-110",
                    b.past && "opacity-40",
                    !b.event?.url && "cursor-default",
                    FOCUS_RING,
                  )}
                  style={{
                    left: `calc(${left}% + 1px)`,
                    width: `calc(${w}% - 2px)`,
                    top: lanes.lane[bi] * (ROW_PX + ROW_GAP_PX),
                    height: ROW_PX,
                    background: free ? freeFill(b.best) : "var(--stone-2)",
                    // A clash outranks a note: both mean "look at this", the clash is the bigger problem.
                    boxShadow: clash ? "inset 0 0 0 1.5px var(--danger)" : b.event?.note ? "inset 0 0 0 1.5px var(--warning)" : undefined,
                  }}
                >
                  {fits ? label : null}
                </button>
              </Tooltip>
            );
          })}
          {showNow && (
            <div className="absolute -top-1 w-0.5 rounded-sm bg-[var(--text-primary)] pointer-events-none" style={{ left: `${dayPct(nowMin)}%`, height: trackPx + 8 }}>
              <span className="absolute -top-4 left-1/2 -translate-x-1/2 font-mono text-2xs bg-[var(--surface)] px-1">{formatClock(nowMin)}</span>
            </div>
          )}
        </div>

        {/* The table view: every block in words, so nothing depends on hover or colour. Folded so the decisions stay in view. */}
        <button
          type="button"
          aria-expanded={listOpen}
          aria-controls="today-day-list"
          onClick={() => setListOpen((v) => !v)}
          className={cn("mt-2.5 text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)] hover:underline rounded-sm", FOCUS_RING)}
        >
          {listOpen ? "Hide the list" : `List all ${agenda.length} blocks`}
        </button>
        <div id="today-day-list" hidden={!listOpen} className="mt-2 border-t border-[var(--border-subtle)] pt-1.5 grid grid-cols-[auto_1fr_auto] gap-x-3.5 text-xs">
          {agenda.map((b, i) => {
            const free = b.kind === "free";
            const cell = cn("py-1.5", i < agenda.length - 1 && "border-b border-[var(--border-subtle)]");
            return (
              <div key={`${b.kind}-${b.start}-${b.event?.id ?? i}`} className="contents">
                <span className={cn(cell, "text-2xs tabular-nums text-[var(--text-secondary)] whitespace-nowrap", b.past && "opacity-45")}>
                  {formatClock(b.start)}–{formatClock(b.end)}
                </span>
                <span className={cn(cell, "min-w-0 truncate", b.past && "opacity-45")}>
                  <span className="inline-block w-2 h-2 rounded-sm mr-2" style={{ background: free ? freeFill(b.best) : "var(--stone-2)" }} />
                  {free ? `Free ${formatMinutes(b.end - b.start)}` : b.event?.title}
                </span>
                <span className={cn(cell, "text-right")}>
                  {b.best ? <DayTag>Best slot{focusTitle ? ` · ${focusTitle}` : ""}</DayTag>
                    // An overlap and a note can both apply; show both rather than drop the note.
                    : agendaClashes[i].length > 0 || b.event?.note ? (
                      <span className="inline-flex flex-wrap justify-end gap-1">
                        {agendaClashes[i].length > 0 && <DayTag warn>Overlaps {agendaClashes[i].map((ci) => agenda[ci].event?.title).filter(Boolean).join(", ")}</DayTag>}
                        {b.event?.note && <DayTag warn>⚠ {b.event.note}</DayTag>}
                      </span>
                    )
                    : b.past ? <DayTag>done</DayTag>
                    : b.event?.location ? <DayTag>{b.event.location}</DayTag>
                    : b.event && attendeeLabel(b.event) ? <DayTag>{attendeeLabel(b.event)}</DayTag> : null}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
