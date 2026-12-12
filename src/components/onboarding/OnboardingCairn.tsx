"use client";

import { createContext } from "react";
import { Check, FolderOpen, Kanban, Mic, Palette, PanelsTopLeft, Sparkles, Wrench, type LucideIcon } from "lucide-react";
import { IsoStack, slabGrey, type IsoSlab } from "@/components/ui/iso-stack";
import { cn } from "@/lib/utils";
import type { OnboardingStep } from "./shared";

/** Each step's mark, drawn flat on its slab's top face. */
const STEP_GLYPH: Partial<Record<OnboardingStep, LucideIcon>> = {
  appearance: Palette,
  "workspace-details": FolderOpen,
  "create-project": Kanban,
  ai: Sparkles,
  tools: Wrench,
  panels: PanelsTopLeft,
  voice: Mic,
  done: Check,
};

/** The step whose slab should drop onto the pile when its screen opens: set by
 *  the wizard when the user moves forward, null when they go back (the slab is
 *  already there) or when a step is rendered on its own. */
export const CairnDropContext = createContext<OnboardingStep | null>(null);

/** Every step in the order the wizard walks it, for telling forward from back. */
const WIZARD_ORDER: readonly OnboardingStep[] = ["welcome", "appearance", "choose-folder", "workspace-details", "create-project", "ai", "tools", "panels", "voice", "done"];

/** The step whose slab lands when the wizard goes from `from` to `to`: `to`
 *  when that's a move forward, null when it's a move back. */
export function landingStep(from: OnboardingStep, to: OnboardingStep): OnboardingStep | null {
  return WIZARD_ORDER.indexOf(to) > WIZARD_ORDER.indexOf(from) ? to : null;
}

/**
 * The wizard's progress as a cairn in the style of the app icon (and the iPhone
 * setup): one slab per step reached, the current step's slab in the accent
 * colour on top with that step's mark on it. The stack keeps room for every
 * step, so it grows upward without moving the page. Moving forward drops the
 * new slab onto the pile (`globals.css`, off under prefers-reduced-motion).
 */
export function OnboardingCairn({ steps, current, drop, className }: {
  steps: readonly OnboardingStep[];
  /** Index into `steps` of the step on screen. */
  current: number;
  /** Animate the current slab landing. */
  drop?: boolean;
  className?: string;
}) {
  const slabs: IsoSlab[] = steps.slice(0, current + 1).map((step, i) => {
    const isTop = i === current;
    const Glyph = STEP_GLYPH[step];
    return {
      id: step,
      fill: isTop ? "var(--accent)" : slabGrey(i),
      className: cn("cairn-step-slab", isTop && drop && "is-landing"),
      // Only the top slab carries its step's mark, as on iPhone.
      glyph: isTop && Glyph
        ? (g) => <Glyph x={g.cx - GLYPH / 2} y={g.cy - GLYPH / 2} width={GLYPH} height={GLYPH} strokeWidth={2.25} color="var(--accent-fg)" aria-hidden />
        : undefined,
    };
  });
  return (
    <IsoStack
      slabs={slabs}
      total={steps.length}
      width={WIDTH}
      layout={LAYOUT}
      outline={1.5}
      className={cn("onboarding-cairn", className)}
      label={`Setup progress: step ${current + 1} of ${steps.length}`}
      testId="onboarding-cairn"
    />
  );
}

/** Sized to sit under the wordmark. Desktop has up to eight steps, so its
 *  slabs are thinner and taper less than the iPhone's six. */
const WIDTH = 136;
const LAYOUT = { taper: 13, depth: 12 };
/** Glyph size in layout units (the layout is 176 units wide). */
const GLYPH = 20;
