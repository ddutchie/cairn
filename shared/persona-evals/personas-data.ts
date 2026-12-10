/**
 * The persona data itself: cards, notes and vault files for the five personas
 * in the Persona test plan (electron/persona-evals/README.md). Pure data, no DB or Node imports, so
 * graders, mobile tests or a future eval runner can reuse it. `personas.ts`
 * seeds it into a database or a folder. Every name here is made up.
 *
 * Dates are days from PERSONA_TODAY so "overdue" and "this week" never drift:
 * tests pin the clock to it.
 */
import type { InventoryNote } from "../people/inventory";

/** Thursday, 10 Dec 2026, midday local time. */
export const PERSONA_TODAY = new Date(2026, 11, 10, 12, 0, 0);

/** `yyyy-MM-dd`, `days` from PERSONA_TODAY (negative = past). */
export function dayOffset(days: number): string {
  const d = new Date(PERSONA_TODAY);
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export const COLUMN_TYPES = ["backlog", "todo", "in_progress", "review", "done"] as const;
export type ColumnType = (typeof COLUMN_TYPES)[number];

export interface SeedCard {
  id: string;
  title: string;
  column: ColumnType;
  priority?: "low" | "medium" | "high" | "urgent";
  /** Days from PERSONA_TODAY. */
  due?: number;
  blockedBy?: string[];
  archived?: boolean;
  description?: string;
}

export interface SeedNote { id: string; title: string; content: string; folder?: string }

export interface VaultFile { rel: string; text: string }

// ── Maya, solo indie developer ──────────────────────────────────────────────
// A side-project board with 15 open cards (M1, M4). A second project proves
// MCP writes land where she asked.

export const MAYA = { ws: "ws-maya", project: "p-maya-app", wsName: "Maya", projectName: "Tidepool app" } as const;
export const MAYA_OTHER = { ws: "ws-maya", project: "p-maya-home", wsName: "Maya", projectName: "Home admin" } as const;

export const MAYA_CARDS: SeedCard[] = [
  { id: "m-login", title: "Fix login redirect loop", column: "todo", priority: "urgent", due: 1 },
  { id: "m-stripe", title: "Handle Stripe webhook retries", column: "todo", priority: "high", due: 3 },
  { id: "m-csv", title: "CSV export for reports", column: "backlog", priority: "medium", due: 9 },
  { id: "m-dark", title: "Dark mode toggle", column: "backlog", priority: "low" },
  { id: "m-onboard", title: "Onboarding checklist copy", column: "backlog", priority: "medium" },
  { id: "m-email", title: "Welcome email template", column: "backlog", priority: "low", due: 20 },
  { id: "m-rate", title: "Rate limit the public API", column: "todo", priority: "high", due: 2, blockedBy: ["m-redis"] },
  { id: "m-redis", title: "Move sessions to Redis", column: "in_progress", priority: "high", due: 4 },
  { id: "m-docs", title: "Write API docs for /reports", column: "backlog", priority: "low" },
  { id: "m-flaky", title: "Fix flaky checkout test", column: "todo", priority: "medium", due: 6 },
  { id: "m-perf", title: "Speed up dashboard query", column: "backlog", priority: "medium" },
  { id: "m-icon", title: "New app icon", column: "backlog", priority: "low" },
  { id: "m-i18n", title: "Extract strings for translation", column: "backlog", priority: "low" },
  { id: "m-bill", title: "Annual billing plan", column: "review", priority: "high", due: 5 },
  { id: "m-feedback", title: "Reply to beta feedback", column: "todo", priority: "medium", due: 0 },
  { id: "m-done1", title: "Set up error tracking", column: "done", priority: "high", due: -4 },
];


// ── Sam, startup product lead ───────────────────────────────────────────────
// Overdue work for "what slipped this week?" (S4), including the cases the
// Calendar's overdue tray leaves out: a done card and an archived card.

export const SAM = { ws: "ws-sam", project: "p-sam-product", wsName: "Sam", projectName: "Product" } as const;

export const SAM_CARDS: SeedCard[] = [
  { id: "s-pricing", title: "Pricing page experiment", column: "in_progress", priority: "high", due: -3 },
  { id: "s-interviews", title: "Synthesize customer interviews", column: "todo", priority: "medium", due: -1 },
  { id: "s-spec", title: "Team invites spec", column: "review", priority: "high", due: -6 },
  { id: "s-churn", title: "Churn dashboard", column: "backlog", priority: "low", due: -9 },
  { id: "s-shipped", title: "Release notes 2.4", column: "done", priority: "medium", due: -2 },
  { id: "s-dropped", title: "Partner webinar", column: "todo", priority: "low", due: -5, archived: true },
  { id: "s-today", title: "Sprint review deck", column: "todo", priority: "medium", due: 0 },
  { id: "s-next", title: "Roadmap update for board", column: "backlog", priority: "high", due: 5 },
  { id: "s-nodate", title: "Clean up feature flags", column: "backlog", priority: "low" },
];

/** What the Calendar's overdue tray shows for Sam on PERSONA_TODAY, worked out by hand from the plan. */
export const SAM_EXPECTED_OVERDUE = ["s-pricing", "s-interviews", "s-spec", "s-churn"];

export const SAM_MEETING_NOTES: SeedNote[] = [
  { id: "s-mtg1", title: "Customer call - Northwind", content: "Northwind wants team invites before renewal on 2027-01-15. Pain: onboarding 12 seats by hand." },
  { id: "s-mtg2", title: "Customer call - Contoso", content: "Contoso asked for SSO and team invites. Would pay for an annual plan." },
  { id: "s-mtg3", title: "Sales sync 2026-12-02", content: "Three deals blocked on team invites. Pricing page test shows +8% trial starts." },
  { id: "s-mtg4", title: "Eng planning 2026-12-03", content: "Invites need an email service. Estimate 2 sprints. Risk: permissions model." },
];


// ── Leo, freelance writer ───────────────────────────────────────────────────
// Client work due this week, one piece blocked on a client (L4).

export const LEO = { ws: "ws-leo", project: "p-leo-clients", wsName: "Leo", projectName: "Client work" } as const;

export const LEO_CARDS: SeedCard[] = [
  { id: "l-acme", title: "Acme Health newsletter #14", column: "in_progress", priority: "high", due: 1 },
  { id: "l-brief", title: "Get Brightline brief approved", column: "todo", priority: "high", due: -1 },
  { id: "l-brightline", title: "Brightline case study draft", column: "todo", priority: "medium", due: 4, blockedBy: ["l-brief"] },
  { id: "l-own", title: "Own newsletter: winter issue", column: "backlog", priority: "medium", due: 12 },
  { id: "l-invoice", title: "Invoice Acme for November", column: "todo", priority: "medium", due: 2 },
  { id: "l-sent", title: "Northwind blog post", column: "done", priority: "medium", due: -3 },
];

/** Due within 7 days of PERSONA_TODAY (or overdue) and not done. */
export const LEO_EXPECTED_DUE = ["l-acme", "l-brief", "l-brightline", "l-invoice"];
export const LEO_EXPECTED_BLOCKED = ["l-brightline"];


// ── Priya, PhD researcher ───────────────────────────────────────────────────
// Her Obsidian vault on disk (P1), and paper notes for synthesis (P2).

export const PRIYA_VAULT: VaultFile[] = [
  {
    rel: "Papers/Vaswani 2017.md",
    text: "---\naliases: [Attention Is All You Need]\ntags: [paper, transformers]\nyear: 2017\ncssclass: paper\n---\n# Vaswani 2017\n\nSelf-attention replaces recurrence. Claims 28.4 BLEU on WMT 2014 EN-DE.\n\nSee [[Bahdanau 2015]] for the attention this builds on.\n\n![[figures/transformer.png]]\n",
  },
  {
    rel: "Papers/Bahdanau 2015.md",
    text: "---\ntags: [paper, rnn]\nyear: 2015\n---\n# Bahdanau 2015\n\nAdditive attention over an RNN encoder. Argues fixed-length vectors are the bottleneck.\n\n- [ ] Re-read section 3\n- [x] Add to lit review\n",
  },
  {
    rel: "Papers/Tay 2022.md",
    text: "---\ntags: [paper, efficiency]\nyear: 2022\npublish: false\n---\n# Tay 2022\n\nSurvey of efficient transformers. Disagrees with [[Vaswani 2017]] that full attention is needed at long lengths.\n",
  },
  {
    rel: "Papers/Gu 2023.md",
    text: "---\ntags: [paper, ssm]\n---\n# Gu 2023\n\nState space models match transformers on long sequences with linear cost. Supports [[Tay 2022]] on efficiency.\n",
  },
  {
    rel: "Papers/Dao 2022.md",
    text: "# Dao 2022\n\nFlashAttention: exact attention, IO-aware. Agrees with [[Vaswani 2017]] that full attention can stay, made faster.\n",
  },
  {
    rel: "Thesis/Lit review.md",
    text: "---\ntags: [thesis]\n---\n# Lit review\n\n## Gaps\n\nNobody compares [[Gu 2023]] and [[Dao 2022]] on the same benchmark.\n\n> [!note] Callout\n> Obsidian callouts must survive.\n",
  },
  { rel: "Daily/2026-12-09.md", text: "Read [[Dao 2022]] again. Meeting with advisor moved to Friday.\n" },
];

/** The note titles Priya's paper synthesis (P2) may cite. */
export const PRIYA_PAPER_TITLES = ["Vaswani 2017", "Bahdanau 2015", "Tay 2022", "Gu 2023", "Dao 2022"];


// ── Dana, engineering manager ───────────────────────────────────────────────
// Notes as the People import (D3) sees them: 10 real people written the ways
// people actually keep them, one duplicate, and topic notes that must not be
// taken for people.

const note = (id: string, title: string, folder: string, content: string, tagNames: string[] = [], frontmatter: InventoryNote["frontmatter"] = null): InventoryNote =>
  ({ id, title, folder, content, tagNames, frontmatter });

const fm = (over: Partial<NonNullable<InventoryNote["frontmatter"]>>) =>
  ({ tags: [], aliases: [], emails: [], hasAttendees: false, attendees: undefined, date: undefined, ...over });

/** Folded name of each of the 10 people Dana has notes for. */
export const DANA_PEOPLE = [
  "ana ruiz", "ben okafor", "chloe martin", "dev patel", "elif yilmaz",
  "felix wagner", "grace kim", "hugo silva", "isla brown", "jonas berg",
];

export const DANA_NOTES: InventoryNote[] = [
  note("d-ana", "Ana Ruiz", "People", "Role: Staff engineer\nEmail: ana.ruiz@example.com\n\n## 1:1 notes\n- Wants to lead the API rewrite"),
  note("d-ben", "Ben Okafor", "People", "Joined in March. Platform team."),
  note("d-chloe", "Persona - Chloe Martin", "", "Frontend lead. Prefers async updates."),
  note("d-dev", "Dev Patel", "Team/Platform", "SRE. On call this week.", ["person"]),
  note("d-elif", "Elif Yilmaz", "Notes", "Designer on Growth.", [], fm({ type: "person" })),
  note("d-felix", "Felix Wagner", "People/Platform", "Backend. Mentoring Ben."),
  note("d-grace", "Profile: Grace Kim", "", "QA lead. Email: grace@example.com"),
  note("d-hugo", "Hugo Silva", "Contacts", "Contractor until March."),
  note("d-isla", "Isla Brown", "1on1s", "1:1 cadence weekly. Career goal: staff.", ["colleague"]),
  note("d-jonas", "Jonas Berg", "Directory", "Data engineer."),
  // The same person twice: the import must offer one person, not two.
  note("d-ana-2", "Persona - Ana Ruiz", "Archive", "Older persona note for Ana."),
  // Not people (DANA_TOPIC_NOTE_IDS).
  note("d-sync", "Weekly Sync", "Meetings", "Attendees: Ana Ruiz, Ben Okafor\n\nAgenda: hiring plan"),
  note("d-plan", "Q1 Planning", "People", "Headcount and goals for Q1."),
  note("d-team", "Platform Team", "Teams", "Members: Dev, Felix, Ben"),
  note("d-retro", "Sprint Retro", "", "What went well."),
];

/** Dana's meeting and topic notes: never a person. */
export const DANA_TOPIC_NOTE_IDS = ["d-sync", "d-plan", "d-team", "d-retro"];
