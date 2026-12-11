/**
 * The "Set up Cairn" screen (`app/settings/setup.tsx`): when it opens by itself,
 * and the line it shows for the AI provider. Pure, so it can be tested in Node.
 *
 * It opens once, right after the first workspace (or the sample) is connected on
 * this phone. After that it is a row in Settings. The flag lives in meta, so it
 * is per phone and never synced.
 */
export const SETUP_SHOWN_KEY = "onboarding.setupShown";

/** Open the setup screen now? Only straight after connecting, and only the first time. */
export function shouldOfferSetup(o: { connectedNow: boolean; shownBefore: string | null }): boolean {
  return o.connectedNow && o.shownBefore !== "1";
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
