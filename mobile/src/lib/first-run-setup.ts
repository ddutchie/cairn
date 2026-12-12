/**
 * The iPhone first-run flow: which steps it has, their order, and when the setup
 * half opens by itself. Pure, so it can be tested in Node.
 *
 * The flow is one full-screen walk: welcome and workspace come before a workspace
 * is connected (rendered by the root layout, outside the navigator), then AI,
 * tools, voice and done run as the `/onboarding` route, before the tabs mount.
 * The setup half runs once, right after the first workspace (or the sample) is
 * connected on this phone; after that the same choices live in Settings, Set up
 * Cairn. The flags live in meta, so they are per phone and never synced.
 */
export const SETUP_SHOWN_KEY = "onboarding.setupShown";

/**
 * "1" while the setup half is owed: set on the first connect, cleared when the
 * flow finishes. If Cairn is closed halfway, the next launch picks it up again.
 */
export const SETUP_PENDING_KEY = "onboarding.setupPending";

/** Open the setup screen now? Only straight after connecting, and only the first time. */
export function shouldOfferSetup(o: { connectedNow: boolean; shownBefore: string | null }): boolean {
  return o.connectedNow && o.shownBefore !== "1";
}

/** Start in the setup flow instead of the tabs? Only while it is still owed. */
export function shouldResumeSetup(o: { pending: string | null; shownBefore: string | null }): boolean {
  return o.pending === "1" && o.shownBefore !== "1";
}

/** Every screen of the first-run flow, in order. */
export type OnboardingStep = "welcome" | "workspace" | "ai" | "tools" | "voice" | "done";

/** The steps before a workspace is connected (the root layout shows them). */
export const CONNECT_STEPS = ["welcome", "workspace"] as const;

/** The setup steps after connecting. Voice is left out where the build can't hold a conversation. */
/** The setup step the user was on, so a relaunch midway picks up there. */
export const SETUP_STEP_KEY = "onboarding.setupStep";

/** Where setup starts: the saved step if this build still has it, else the first. */
export function resumeStep(steps: readonly OnboardingStep[], saved: string | null): OnboardingStep {
  const found = steps.find((s) => s === saved);
  return found ?? steps[0];
}

/**
 * Where the setup screen opens. A replay from Settings always starts at the
 * first step and ignores any saved one, since that belongs to a first run.
 */
export function setupStartStep(o: { steps: readonly OnboardingStep[]; saved: string | null; replay: boolean }): OnboardingStep {
  return o.replay ? o.steps[0] : resumeStep(o.steps, o.saved);
}

export function setupSteps(o: { voice: boolean }): OnboardingStep[] {
  return o.voice ? ["ai", "tools", "voice", "done"] : ["ai", "tools", "done"];
}

/** The whole flow, so the progress dots count the same screens on both halves. */
export function onboardingSteps(o: { voice: boolean }): OnboardingStep[] {
  return [...CONNECT_STEPS, ...setupSteps(o)];
}

/** Where the dots stand: 0-based index and the count. An unknown step reads as the first. */
export function stepProgress(steps: readonly OnboardingStep[], step: OnboardingStep): { index: number; total: number } {
  const index = steps.indexOf(step);
  return { index: index < 0 ? 0 : index, total: steps.length };
}

/** The step after this one, or null on the last. */
export function nextStep(steps: readonly OnboardingStep[], step: OnboardingStep): OnboardingStep | null {
  const i = steps.indexOf(step);
  return i >= 0 && i < steps.length - 1 ? steps[i + 1] : null;
}

/** The step before this one within `steps`, or null on the first. */
export function prevStep(steps: readonly OnboardingStep[], step: OnboardingStep): OnboardingStep | null {
  const i = steps.indexOf(step);
  return i > 0 ? steps[i - 1] : null;
}

/**
 * Where the connect half opens. Someone who has been through setup on this phone
 * before (they removed their last workspace) goes straight to the workspace
 * choice instead of being welcomed again.
 */
export function firstConnectStep(o: { shownBefore: string | null }): "welcome" | "workspace" {
  return o.shownBefore === "1" ? "workspace" : "welcome";
}

/** The ways a workspace reaches this phone, in the order the workspace step lists them. */
export type SyncMethod = "icloud" | "dropbox" | "bucket";

/** Dropbox shows only once Cairn's Dropbox app is registered in this build. */
export function syncMethods(o: { dropbox: boolean }): SyncMethod[] {
  return o.dropbox ? ["icloud", "dropbox", "bucket"] : ["icloud", "bucket"];
}

/** What the done screen says about voice conversations. */
export function voiceStatusLine(o: { supported: boolean; on: boolean; naturalVoice: boolean }): string {
  if (!o.supported) return "Needs a newer build of Cairn";
  if (!o.on) return "Off. Turn it on any time in Settings.";
  return o.naturalVoice ? "On, with the natural voice" : "On, with the iPhone voice";
}

/** What the setup screen says about chat's provider. */
export function aiStatusLine(o: {
  pref: "apple" | "openai";
  configured: boolean;
  name?: string | null;
  model?: string | null;
}): string {
  if (o.pref === "apple") return "Apple Intelligence";
  if (!o.configured) return "Not set up yet";
  const parts = [o.name?.trim(), o.model?.trim()].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : "Set up";
}

/** What the setup screen says about installed connectors (MCP servers and services). */
export function connectionsLine(names: string[]): string {
  const clean = names.map((n) => n.trim()).filter(Boolean);
  if (clean.length === 0) return "None yet. Add GitHub, Linear, Notion and more.";
  if (clean.length === 1) return clean[0];
  if (clean.length === 2) return `${clean[0]} and ${clean[1]}`;
  return `${clean[0]}, ${clean[1]} and ${clean.length - 2} more`;
}
