/**
 * Approvals in voice mode: what the voice may say, and when a spoken answer
 * counts.
 *
 * The rule: the voice reads every ask aloud, but a spoken yes is accepted only
 * for routine asks about Cairn's own data that can be undone. Deletes, merges,
 * anything that reaches outside Cairn (connectors, the shell, subagents),
 * escalations, and asks raised by a rule, the reviewer or a protected path
 * need a click on the card. A spoken answer is only ever a one-off decision:
 * no standing grant is given by voice. Pure.
 */
import type { RiskClass } from "../agent/risk";
import { confirmsByDefault } from "../agent/tool-risk";

/** The part of an engine `approval/asked` ask the voice needs. */
export interface VoiceAsk {
  callId: string;
  nonce: string;
  tool: string;
  risk: RiskClass;
  title: string;
  preview?: string;
  /** What raised the ask; only "mode" is routine. */
  source?: string;
  escalation?: boolean;
  args?: Record<string, unknown>;
}

export type SpokenAnswer = "yes" | "no" | "unclear";

/** How the card is answered on this device: a click on desktop, a tap on the phone. */
export type CardAction = "click" | "tap";

/** Said when an ask needs the card rather than a spoken yes. */
export function needsCardLine(cardAction: CardAction = "click"): string {
  return `That one needs a ${cardAction} on the card.`;
}

/** True when a spoken yes may approve this ask. Everything else needs a click. */
export function canApproveBySpeech(ask: VoiceAsk): boolean {
  if (ask.escalation) return false;
  // Only an ask raised by the user's approval mode is routine. A missing source
  // (e.g. a projection that lost it) is treated as not routine.
  if (ask.source !== "mode") return false;
  if (ask.risk !== "WRITE_CAIRN") return false;
  if (confirmsByDefault(ask.tool, ask.args ?? {})) return false;
  return true;
}

const YES = new Set(["yes", "yeah", "yep", "yup", "sure", "ok", "okay", "go ahead", "do it", "approve", "approved", "yes please", "please do", "go for it", "affirmative", "correct"]);
const NO = new Set(["no", "nope", "nah", "don't", "do not", "stop", "cancel", "deny", "denied", "no thanks", "no thank you", "not now", "wait", "hold on", "negative"]);

/**
 * Read a short spoken reply as yes, no or unclear. Only a short, plain answer
 * counts; anything longer, mixed or hedged is unclear (which the caller treats
 * as no and leaves the card on screen).
 */
export function parseSpokenAnswer(transcript: string): SpokenAnswer {
  const words = transcript
    .toLowerCase()
    .replace(/[^a-z' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!words) return "unclear";
  if (words.split(" ").length > 4) return "unclear";
  const phrase = words.replace(/^(um|uh|er|so|well|oh)\s+/, "");
  if (YES.has(phrase)) return "yes";
  if (NO.has(phrase)) return "no";
  // "yes go ahead", "no don't": a clear first word with a compatible rest.
  const [first, ...rest] = phrase.split(" ");
  const tail = rest.join(" ");
  if (YES.has(first) && (YES.has(tail) || tail === "please")) return "yes";
  if (NO.has(first) && (NO.has(tail) || tail === "thanks" || tail === "thank you")) return "no";
  return "unclear";
}

/** Words that end the agent's current turn when said on their own. */
export function isStopCommand(transcript: string): boolean {
  const t = transcript.toLowerCase().replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  return /^(?:(?:please|ok|okay|hey cairn)\s+)?(?:stop|cancel|stop that|cancel that|never mind|nevermind|abort)(?:\s+(?:please|now|it))?$/.test(t);
}

function trimForSpeech(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.lastIndexOf(" ", max);
  return `${clean.slice(0, cut > 0 ? cut : max)}…`;
}

/**
 * What the voice says for an ask. `action` is the step in words (the renderer
 * passes the humanized tool line, e.g. "Editing note Q1 Planning"); the ask's
 * own title is only the tool name.
 */
export function approvalPrompt(ask: VoiceAsk, action?: string, cardAction: CardAction = "click"): string {
  const step = trimForSpeech(action?.trim() || ask.title || ask.tool, 120).replace(/[.?!…]+$/, "");
  const how = canApproveBySpeech(ask) ? "Say yes to go ahead, or no." : needsCardLine(cardAction);
  return `I need your OK for this: ${lowerFirst(step)}. ${how}`;
}

function lowerFirst(text: string): string {
  // Keep acronyms and names ("PR", "Q1 Planning") as they are.
  if (/^[A-Z][a-z]/.test(text)) return text[0].toLowerCase() + text.slice(1);
  return text;
}

const PRESENT: Record<string, string> = {
  read: "read", updated: "update", added: "add", created: "create", moved: "move", renamed: "rename",
  listed: "list", deleted: "delete", searched: "search", wrote: "write", used: "use", tagged: "tag",
  saved: "save", removed: "remove", unlinked: "unlink", suggested: "suggest", scanned: "scan",
  reindexed: "reindex", ran: "run", logged: "log", loaded: "load", linked: "link", kept: "keep",
  found: "find", edited: "edit", drafted: "draft", connected: "connect", claimed: "claim", asked: "ask",
  archived: "archive", sent: "send", made: "make", opened: "open", closed: "close", posted: "post",
};

/**
 * Turn a transcript line ("Saved note Groceries") into the step the approval is
 * about ("save note Groceries"), so the voice can say "I need your OK for this:
 * save note Groceries." Lines that don't start with a known verb are kept.
 */
export function actionForApproval(line: string): string {
  const m = line.trim().match(/^(\S+)(\s.*)?$/);
  if (!m) return line.trim();
  const present = PRESENT[m[1]!.toLowerCase()];
  return present ? `${present}${m[2] ?? ""}` : line.trim();
}
