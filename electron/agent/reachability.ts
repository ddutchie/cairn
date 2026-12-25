/**
 * Whether a failed model request means "offline" (worth waiting out) or "wrong address" (not).
 * An unknown host name looks the same in both cases, so it only counts as offline when the host
 * has answered since the app started, or this machine has no network at all.
 */
import * as os from "node:os";
import { unreachableKind } from "../../shared/agent/retry";

const answered = new Set<string>();

function hostOf(baseUrl: string): string {
  try { return new URL(baseUrl).host; } catch { return baseUrl; }
}

/** Any HTTP response counts, an error included. */
export function noteAnswered(baseUrl: string): void {
  answered.add(hostOf(baseUrl));
}

/** Loopback and self-assigned addresses exist without a network. */
function hasNetwork(): boolean {
  return Object.values(os.networkInterfaces()).flat()
    .some((a) => a && !a.internal && !a.address.startsWith("169.254.") && !a.address.toLowerCase().startsWith("fe80"));
}

export function isOffline(message: string | undefined, baseUrl: string, network: () => boolean = hasNetwork): boolean {
  const kind = unreachableKind(message);
  return kind === "certain" || (kind === "unknown-host" && (answered.has(hostOf(baseUrl)) || !network()));
}
