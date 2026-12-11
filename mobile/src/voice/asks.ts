/**
 * The phone's confirmation cards as asks the voice reads aloud.
 *
 * On iPhone every card (a delete, an archive or merge, a connector call that
 * leaves the phone) is one that a spoken yes may not approve, the same rule the
 * desktop applies to those asks. The voice reads the card, says it needs a tap,
 * and a spoken no or "stop" cancels it. Pure.
 */
import { approvalPrompt, type VoiceAsk } from "@cairn/shared/voice/approvals";

import type { PendingConfirm } from "@/chat/confirm-store";

export interface SpokenAsk {
  ask: VoiceAsk;
  action: string;
  prompt: string;
}

export function confirmCallId(id: number): string {
  return `confirm-${id}`;
}

export function spokenAskFor(card: PendingConfirm): SpokenAsk {
  const ask: VoiceAsk = {
    callId: confirmCallId(card.id),
    nonce: "",
    tool: "confirm",
    risk: "EXTERNAL",
    title: card.title,
    preview: card.detail,
    // Raised by the card, not the mode: a spoken yes never counts here.
    source: "card",
  };
  const action = card.title.replace(/[“”"]/g, "").trim();
  return { ask, action, prompt: approvalPrompt(ask, action, "tap") };
}
