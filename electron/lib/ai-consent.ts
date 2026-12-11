/**
 * Ask before notes go to a cloud AI provider (desktop side of
 * `shared/agent/ai-privacy.ts`; iPhone does the same in
 * `mobile/src/chat/ai-consent.ts`).
 *
 * The first model request to a new cloud host asks once, with a native dialog;
 * Allow is remembered per host in `<userData>/ai-consent.json`. Hosts on this
 * machine or the local network never ask. A decline isn't remembered, so the
 * next request asks again rather than failing silently.
 *
 * Every model call passes through here: engine turns and compaction
 * (`AgentHost`, via the `consent` dep wired in `electron/ipc/engine/host.ts`)
 * and one-shot calls (`runOneShot`). A scheduled automation can't ask anyone,
 * so it fails with a message that says where to allow the host.
 */
import fs from "node:fs";
import path from "node:path";
import { findUserDataDir } from "../runtime/port-discovery";
import { AiConsentDeclinedError, aiConsentQuestion, endpointHost, hostNeedingConsent, type AiConsentState } from "../../shared/agent/ai-privacy";

const CONSENT_FILE = "ai-consent.json";

export type { AiConsentState };

export interface AiConsentDeps {
  read(): AiConsentState;
  write(state: AiConsentState): void;
  /** Ask the person; resolves true for Allow. */
  ask(host: string): Promise<boolean>;
  /** True when someone is at the app (a Cairn window has focus), so a run that may be unattended can still ask. */
  present?(): boolean;
}

const DEFAULT_STATE: AiConsentState = { askBeforeSending: true, allowedHosts: [] };

function consentPath(): string | null {
  const dir = findUserDataDir();
  return dir ? path.join(dir, CONSENT_FILE) : null;
}

export function readAiConsent(): AiConsentState {
  const file = consentPath();
  if (!file) return { ...DEFAULT_STATE };
  try {
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<AiConsentState>;
    return {
      askBeforeSending: raw.askBeforeSending !== false,
      allowedHosts: Array.isArray(raw.allowedHosts) ? raw.allowedHosts.filter((h): h is string => typeof h === "string").map((h) => h.toLowerCase()) : [],
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

export function writeAiConsent(state: AiConsentState): void {
  const file = consentPath();
  if (!file) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const clean: AiConsentState = { askBeforeSending: state.askBeforeSending, allowedHosts: [...new Set(state.allowedHosts.map((h) => h.toLowerCase()))].sort() };
  fs.writeFileSync(file, JSON.stringify(clean, null, 2), "utf8");
}

async function askWithDialog(host: string): Promise<boolean> {
  const { BrowserWindow, dialog } = await import("electron");
  const { title, body } = aiConsentQuestion(host);
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  const opts = {
    type: "question" as const,
    title: "Cairn",
    message: title,
    detail: body,
    buttons: ["Allow", "Don't allow"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const { response } = parent ? await dialog.showMessageBox(parent, opts) : await dialog.showMessageBox(opts);
  return response === 0;
}

function appHasFocus(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { BrowserWindow } = require("electron") as typeof import("electron");
    return BrowserWindow.getFocusedWindow() != null;
  } catch {
    return false;
  }
}

const defaultDeps: AiConsentDeps = { read: readAiConsent, write: writeAiConsent, ask: askWithDialog, present: appHasFocus };

/** One question per host at a time: turns that start together share the answer. */
const pending = new Map<string, Promise<boolean>>();

export interface EnsureOptions {
  /**
   * True for a run that may have nobody at the app (an automation or Today run,
   * scheduled or started by hand). It asks only while a Cairn window has focus;
   * otherwise it stops with a message that says where to allow the host.
   */
  unattended?: boolean;
}

/**
 * Resolve when Cairn may send to `baseUrl`'s host, asking the first time.
 * Throws AiConsentDeclinedError when the person declines, or when the run is
 * unattended and the host was never allowed.
 */
export async function ensureAiConsent(baseUrl: string, opts: EnsureOptions = {}, deps: AiConsentDeps = defaultDeps): Promise<void> {
  // Only the Electron app has a person to ask; plain-Node runs (tests, the MCP binary) pass deps explicitly or skip.
  if (deps === defaultDeps && !process.versions.electron) return;
  const state = deps.read();
  if (!state.askBeforeSending) return;
  const host = hostNeedingConsent(baseUrl, new Set(state.allowedHosts));
  if (!host) return;
  if (opts.unattended && !deps.present?.()) throw new AiConsentDeclinedError(host, true);
  let answer = pending.get(host);
  if (!answer) {
    answer = deps.ask(host).finally(() => pending.delete(host));
    pending.set(host, answer);
  }
  if (!(await answer)) throw new AiConsentDeclinedError(host);
  const latest = deps.read();
  if (!latest.allowedHosts.includes(host)) deps.write({ ...latest, allowedHosts: [...latest.allowedHosts, host] });
}

/** Settings → AI → Privacy: allow a host ahead of time (so automations can use it). */
export function allowAiHost(baseUrlOrHost: string, deps: Pick<AiConsentDeps, "read" | "write"> = defaultDeps): AiConsentState {
  const host = endpointHost(baseUrlOrHost);
  const state = deps.read();
  if (!host || state.allowedHosts.includes(host)) return state;
  const next = { ...state, allowedHosts: [...state.allowedHosts, host] };
  deps.write(next);
  return deps.read();
}

/** Settings → AI → Privacy: forget a host, so the next request asks again. */
export function revokeAiHost(host: string, deps: Pick<AiConsentDeps, "read" | "write"> = defaultDeps): AiConsentState {
  const state = deps.read();
  const h = host.toLowerCase();
  deps.write({ ...state, allowedHosts: state.allowedHosts.filter((x) => x !== h) });
  return deps.read();
}

/** Settings → AI → Privacy: turn the ask on or off. */
export function setAskBeforeSending(on: boolean, deps: Pick<AiConsentDeps, "read" | "write"> = defaultDeps): AiConsentState {
  deps.write({ ...deps.read(), askBeforeSending: on });
  return deps.read();
}
