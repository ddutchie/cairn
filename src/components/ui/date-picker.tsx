"use client";

import React, { useRef, useState } from "react";
import { DayPicker, type DayPickerProps } from "react-day-picker";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { format, parse, isValid, startOfToday } from "date-fns";
import { Calendar, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Popover, PopoverContent, PopoverTrigger, keepFocusInDialog } from "./popover";

interface DatePickerProps {
  value?: string; // ISO date string "YYYY-MM-DD"
  onChange: (value: string | undefined) => void;
  placeholder?: string;
  className?: string;
  /** Names the control for screen readers; the chosen value stays in the name ("Schedule: 7:00 AM"). */
  ariaLabel?: string;
  /** Disable dates before today (today remains selectable). */
  disablePast?: boolean;
}

export function DatePicker({ value, onChange, placeholder = "Pick a date", className, disablePast, ariaLabel }: DatePickerProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const selected = value ? parse(value, "yyyy-MM-dd", new Date()) : undefined;
  const isValidDate = selected && isValid(selected);

  function handleSelect(day: Date | undefined) {
    onChange(day ? format(day, "yyyy-MM-dd") : undefined);
    setOpen(false);
  }

  function handleClear(e: React.MouseEvent) {
    e.stopPropagation();
    onChange(undefined);
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
    <div className={cn("relative", className)}>
      <PopoverTrigger asChild>
      <button
        ref={triggerRef}
        type="button"
        className={cn(
          "w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-xs border transition-colors text-left",
          "bg-[var(--surface-2)] border-[var(--border)]",
          open ? "border-[var(--accent)]" : "hover:border-[var(--accent)]/50",
          isValidDate ? "text-[var(--text-secondary)]" : "text-[var(--text-tertiary)]"
        )}
      >
        <Calendar size={11} className="flex-shrink-0 text-[var(--text-tertiary)]" />
        <span className="flex-1 truncate">
          {ariaLabel && <span className="sr-only">{ariaLabel}: </span>}
          {isValidDate ? format(selected, "MMM d, yyyy") : placeholder}
        </span>
        {isValidDate && (
          <span
            role="button"
            onClick={handleClear}
            className="flex-shrink-0 text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
          >
            <X size={10} />
          </span>
        )}
      </button>
      </PopoverTrigger>

      {/* Radix Popover: portaled (escapes a Dialog's transform and overflow), and its focus
          scope stacks above a modal Dialog's trap so the keyboard can reach the days. */}
      <PopoverContent align="start" sideOffset={4} className="z-[100] rounded-xl p-2" onFocusOutside={(e) => keepFocusInDialog(triggerRef, () => setOpen(false))(e)}>
          <DayPicker
            mode="single"
            selected={isValidDate ? selected : undefined}
            defaultMonth={isValidDate ? selected : undefined}
            onSelect={handleSelect}
            showOutsideDays
            disabled={disablePast ? { before: startOfToday() } : undefined}
            components={{
              Chevron: ({ orientation }: { orientation?: string }) =>
                orientation === "left"
                  ? <ChevronLeft size={13} />
                  : <ChevronRight size={13} />,
            } as DayPickerProps["components"]}
            classNames={{
              root:        "text-xs",
              months:      "flex flex-col",
              month:       "space-y-2",
              month_caption: "flex items-center justify-between px-1 py-1",
              caption_label: "text-xs font-semibold text-[var(--text-primary)]",
              nav:         "flex items-center gap-1",
              button_previous: "p-1 rounded hover:bg-[var(--surface-2)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors",
              button_next:     "p-1 rounded hover:bg-[var(--surface-2)] text-[var(--text-tertiary)] hover:text-[var(--text-primary)] transition-colors",
              weeks:       "space-y-0.5",
              weekdays:    "flex",
              weekday:     "w-8 text-center text-xs font-medium text-[var(--text-tertiary)] py-1",
              week:        "flex",
              day:         "w-8 h-8 flex items-center justify-center rounded-md text-sm text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)] transition-colors cursor-pointer",
              day_button:  "w-full h-full flex items-center justify-center rounded-md",
              selected:    "bg-[var(--accent)] text-[var(--background)] hover:bg-[var(--accent-hover)] hover:text-[var(--background)]",
              today:       "font-semibold text-[var(--accent)]",
              outside:     "text-[var(--text-tertiary)] opacity-30",
              disabled:    "opacity-20 cursor-not-allowed",
            }}
          />
      </PopoverContent>
    </div>
    </Popover>
  );
}
