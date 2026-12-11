/**
 * Cairn — Settings → AI → Privacy (`ai:privacy:*`). Reads and changes the
 * remembered answers to "Send your data to <host>?"; the ask itself lives in
 * `lib/ai-consent.ts`.
 */

import { registerContractHandle } from "./registry";
import { handle } from "./result-helpers";
import { allowAiHost, readAiConsent, revokeAiHost, setAskBeforeSending } from "../lib/ai-consent";

function requireString(value: unknown, what: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${what} is required`);
  return value;
}

export function registerAiPrivacyHandlers(): void {
  registerContractHandle("ai:privacy:get", () => handle(() => readAiConsent()));
  registerContractHandle("ai:privacy:setAsk", (_e, on) => handle(() => setAskBeforeSending(on === true)));
  registerContractHandle("ai:privacy:allowHost", (_e, target) =>
    handle(() => allowAiHost(requireString(target, "A provider address"))));
  registerContractHandle("ai:privacy:revokeHost", (_e, host) =>
    handle(() => revokeAiHost(requireString(host, "A host"))));
}
