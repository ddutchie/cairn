"use client";

/**
 * "At a glance" on a person's page: what the People view's other tabs say
 * about this one person, in one strip. Their local time and the hours you
 * share (Time zones), how your meeting rhythm stands (Rhythm), what they are
 * to you, their teams and where they are (Map). Each fact shows only when
 * there is something to say; the strip is left out when there is nothing.
 */
import React, { useMemo } from "react";
import { useCairnStore } from "@/store";
import { MicroLabel } from "@/components/ui/labels";
import { StatusDot } from "@/components/ui/status-dot";
import { useNow } from "@/lib/viz/hooks";
import { findMe } from "@/lib/people/network";
import { buildZoneModel, formatDiff } from "../../../shared/people/zones";
import { buildRhythm, rhythmStateLabel, type RhythmState } from "../../../shared/people/rhythm";
import { CADENCE_LABELS, RELATIONSHIP_LABELS } from "./people-model";

const RHYTHM_COLOR: Record<RhythmState, string> = {
  overdue: "var(--danger)", soon: "var(--warning)", ok: "var(--success)", never: "var(--text-tertiary)",
};

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt><MicroLabel>{label}</MicroLabel></dt>
      <dd className="mt-0.5 text-sm text-[var(--text-primary)]">{children}</dd>
    </div>
  );
}

export function PersonGlance({ personId, teams }: { personId: string; teams: ReadonlyArray<{ teamId: string; name: string }> }) {
  const people = useCairnStore((s) => s.people);
  const now = useNow(60_000);
  const person = people.find((p) => p.id === personId);
  const zone = useMemo(() => {
    if (!person || person.isMe) return null;
    return buildZoneModel([person], findMe(people), new Date(now)).rows[0] ?? null;
  }, [person, people, now]);
  const rhythm = useMemo(() => (person ? buildRhythm([person], new Date(now)).rows[0] ?? null : null), [person, now]);

  if (!person) return null;
  const toYou = person.relationship.map((r) => r.label || RELATIONSHIP_LABELS[r.type]);
  const facts: React.ReactNode[] = [];

  if (zone) {
    const state = zone.asleep ? "asleep" : zone.atWork ? "at work" : null;
    facts.push(
      <Fact key="time" label="Their time">
        <span className="tabular-nums">{zone.localTime}</span>{" "}
        <span className="text-xs text-[var(--text-tertiary)]">{formatDiff(zone.diffMinutes)}{state ? ` · ${state}` : ""}</span>
        <span className="block text-2xs text-[var(--text-tertiary)]">{zone.overlap > 0 ? `${zone.overlap}h of your working day shared` : "No shared working hours"}</span>
      </Fact>,
    );
  }
  if (rhythm) {
    facts.push(
      <Fact key="rhythm" label="Rhythm">
        <span className="inline-flex items-center gap-1.5" style={{ color: RHYTHM_COLOR[rhythm.state] }}>
          <StatusDot color={RHYTHM_COLOR[rhythm.state]} />{rhythmStateLabel(rhythm)}
        </span>
        <span className="block text-2xs text-[var(--text-tertiary)]">
          {CADENCE_LABELS[person.cadence!]}{rhythm.sinceDays === null ? "" : `, last met ${rhythm.sinceDays} ${rhythm.sinceDays === 1 ? "day" : "days"} ago`}
        </span>
      </Fact>,
    );
  }
  if (toYou.length > 0 && !person.isMe) facts.push(<Fact key="rel" label="To you">{toYou.join(", ")}</Fact>);
  if (teams.length > 0) facts.push(<Fact key="teams" label={teams.length === 1 ? "Team" : "Teams"}>{teams.map((t) => t.name).join(", ")}</Fact>);
  if (person.location) facts.push(<Fact key="where" label="Where">{person.location}</Fact>);

  if (facts.length === 0) return null;
  return (
    <section aria-label="At a glance" className="mb-9">
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(10rem,1fr))] gap-x-6 gap-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-2)] px-4 py-3 shadow-elev-1">
        {facts}
      </dl>
    </section>
  );
}
