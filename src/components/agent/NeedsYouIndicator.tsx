"use client";

/**
 * "Needs you" in the top rail: shown on every view whenever a coding session waits for an approval
 * or an answer. The popover names the project and the ask, answers simple approvals in place, and
 * otherwise opens the session. New asks are announced (polite live region) and, when the window is
 * not focused, raise an OS notification.
 */

import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { BellRing } from "lucide-react";
import { useCairnStore } from "@/store";
import { useNeedsYou } from "@/hooks/useNeedsYou";
import { askAnnouncement, type SessionAsk } from "@/lib/conversation/needs-you";
import { openCodingSession } from "@/store/coding-sessions";
import { sessionClient } from "@/lib/ipc/session";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Button, FOCUS_RING } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { redactSensitiveText } from "@/lib/redact-agent-transcript";

const askKey = (ask: SessionAsk) => `${ask.sessionId}:${ask.call?.callId ?? ask.kind}`;

/**
 * Raise an OS notification for an ask while the window is in the background. Click opens the session.
 * The label can quote a command, and notifications show on the lock screen, so secrets are hidden.
 */
function notifyInBackground(ask: SessionAsk, projectName: string | undefined): void {
  if (typeof Notification === "undefined" || typeof document === "undefined" || document.hasFocus()) return;
  const show = () => {
    const n = new Notification(askAnnouncement(ask), { body: [projectName, ask.label && redactSensitiveText(ask.label)].filter(Boolean).join(" · "), tag: askKey(ask) });
    n.onclick = () => { window.focus(); void openCodingSession(ask.sessionId); n.close(); };
  };
  if (Notification.permission === "granted") show();
  else if (Notification.permission !== "denied") void Notification.requestPermission().then((p) => { if (p === "granted") show(); });
}

export function NeedsYouIndicator() {
  const asks = useNeedsYou();
  const projects = useCairnStore(useShallow((s) => s.projects));
  const [open, setOpen] = useState(false);
  const [answering, setAnswering] = useState<Set<string>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  const seen = useRef<Set<string> | null>(null);
  const projectName = (id: string) => projects.find((p) => p.id === id)?.name;

  // Announce asks that are new since the last render (not the ones there at startup).
  useEffect(() => {
    const keys = new Set(asks.map(askKey));
    if (seen.current) {
      const fresh = asks.filter((a) => !seen.current!.has(askKey(a)));
      if (fresh.length > 0) {
        setAnnouncement(askAnnouncement(fresh[0]));
        for (const ask of fresh) notifyInBackground(ask, projectName(ask.projectId));
      }
    }
    seen.current = keys;
    // projectName reads `projects`, which only labels the notification.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asks]);

  const live = <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{announcement}</span>;
  if (asks.length === 0) return live;

  const respond = (ask: SessionAsk, approved: boolean) => {
    if (!ask.call) return;
    const key = askKey(ask);
    setAnswering((prev) => new Set(prev).add(key));
    void sessionClient.respondTool(ask.sessionId, ask.call.callId, approved, undefined, undefined, ask.call.approvalNonce)
      .catch(() => undefined)
      .finally(() => setAnswering((prev) => { const next = new Set(prev); next.delete(key); return next; }));
  };
  const first = asks[0];
  const summary = asks.length === 1 ? askAnnouncement(first) : `${asks.length} agent sessions need you`;

  return (
    <>
      {live}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`Needs you: ${summary}`}
            data-testid="needs-you"
            className={cn(
              "flex items-center gap-1.5 h-7 px-2 rounded-full text-xs font-medium transition-colors",
              "text-[var(--warning)] bg-[color-mix(in_srgb,var(--warning)_12%,transparent)] hover:bg-[color-mix(in_srgb,var(--warning)_20%,transparent)]",
              FOCUS_RING,
            )}
          >
            <BellRing size={12} aria-hidden />
            <span className="hidden lg:inline">Needs you</span>
            {asks.length > 1 && <span className="font-mono text-2xs">{asks.length}</span>}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" aria-label="Agent sessions that need you" className="w-80 max-h-96 overflow-y-auto p-1">
          <ul className="space-y-0.5">
            {asks.map((ask) => {
              const key = askKey(ask);
              const busy = answering.has(key);
              return (
                <li key={key} className="rounded-md px-2.5 py-2 hover:bg-[var(--surface-2)]">
                  <p className="truncate text-2xs text-[var(--text-tertiary)]">
                    {[projectName(ask.projectId), ask.sessionTitle].filter(Boolean).join(" · ")}
                  </p>
                  <p className="mt-0.5 text-sm text-[var(--text-primary)] break-words">{ask.label}</p>
                  <div className="mt-1.5 flex items-center justify-end gap-1">
                    <Button variant="ghost" size="xs" onClick={() => { setOpen(false); void openCodingSession(ask.sessionId); }}>
                      Open session
                    </Button>
                    {ask.simple && ask.call && (
                      <>
                        <Button variant="ghost" size="xs" disabled={busy} onClick={() => respond(ask, false)}>Deny</Button>
                        <Button variant="accent" size="xs" disabled={busy} onClick={() => respond(ask, true)}>Allow once</Button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </PopoverContent>
      </Popover>
    </>
  );
}
