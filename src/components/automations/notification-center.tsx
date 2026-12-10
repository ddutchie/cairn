"use client";

import { useEffect, useRef } from "react";
import { Bell, Bot, Check, CheckCheck, Zap, ExternalLink, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CountBadge } from "@/components/ui/count-badge";
import { EmptyState } from "@/components/ui/empty-state";
import { Tooltip } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn, formatRelative } from "@/lib/utils";
import { revealNote, revealCard } from "@/lib/events";
import { useClickOutside } from "@/hooks/useClickOutside";
import { useEscapeKey } from "@/hooks/useEscapeKey";
import { openCodingSession } from "@/store/coding-sessions";

function toolIcon(tool: string): React.ReactNode {
  if (tool === "automation_run" || tool === "automation_approval") return <Zap size={13} className="text-[var(--accent)]" />;
  if (tool.startsWith("agent_")) return <Bot size={13} className={tool === "agent_failed" ? "text-[var(--danger)]" : "text-[var(--accent)]"} />;
  return <Bell size={13} className="text-[var(--text-tertiary)]" />;
}

/**
 * In-app notification center — a thin popover (like the sync indicator) shown
 * top-right over whatever is open. Rows that reference a note/task navigate to
 * it in place (the popup stays open) so you can jump to the result without
 * dismissing. Closes on outside click / Escape.
 */
export function NotificationCenter({ onClose }: { onClose: () => void }) {
  const { notifications, notificationUnreadCount, fetchNotifications, markNotificationRead, markAllNotificationsRead, clearNotifications } =
    useCairnStore(useShallow((s) => ({
      notifications: s.notifications,
      notificationUnreadCount: s.notificationUnreadCount,
      fetchNotifications: s.fetchNotifications,
      markNotificationRead: s.markNotificationRead,
      markAllNotificationsRead: s.markAllNotificationsRead,
      clearNotifications: s.clearNotifications,
    })));

  const { setView, openSession } = useCairnStore(useShallow((s) => ({ setView: s.setView, openSession: s.openSession })));

  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void fetchNotifications();
    // Keep the list live while the popover is open (new runs/completions land
    // without reopening).
    const t = setInterval(() => {
      void fetchNotifications();
    }, 3_000);
    return () => clearInterval(t);
  }, [fetchNotifications]);

  // Close on outside click / Escape (the popover only exists while open).
  // Clicking the bell itself is a toggle, not an outside click — the bell
  // button carries data-notification-toggle (TitleBar / sidebar), so it's
  // ignored here and the button's onClick flips the open state. Without this
  // the outside mousedown would close the popup and the button's click would
  // immediately reopen it, making the bell look stuck open.
  useClickOutside(wrapRef, onClose, true, { ignore: "[data-notification-toggle]" });
  useEscapeKey(onClose);

  const unread = notifications.filter((n) => !n.read);
  const sorted = [...unread, ...notifications.filter((n) => n.read)];

  return (
    <div ref={wrapRef} className="fixed top-[calc(40px+8px)] right-3 z-50 w-80 rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-elev-2 animate-fade-in flex flex-col overflow-hidden">
      {/* Header */}
      <div className="flex items-center gap-2 px-3 py-2 border-b border-[var(--border-subtle)] bg-[var(--surface-2)]">
        <Bell size={13} className="text-[var(--accent)]" />
        <span className="text-xs font-semibold text-[var(--text-primary)]">Notifications</span>
        {notificationUnreadCount > 0 && (
          <CountBadge count={notificationUnreadCount} tone="accent" className="text-2xs px-1.5 py-0.5" />
        )}
        <Button variant="ghost" size="xs" className="ml-auto" onClick={() => void markAllNotificationsRead()} disabled={notificationUnreadCount === 0}>
          <CheckCheck size={12} className="mr-1" /> Mark all read
        </Button>
      </div>

      {/* List */}
      <div className="flex-1 overflow-y-auto max-h-80 pb-1">
        {notifications.length === 0 ? (
          <EmptyState
            icon={Bell}
            title="No notifications yet"
            description="Automation completions and app activity will appear here."
            className="py-6"
          />
        ) : (
          sorted.map((n) => {
            // "approval"-targeted notifications are historical only — the DB
            // inbox they pointed at was retired; render them as plain rows.
            const targetable =
              n.targetId !== null &&
              (n.targetType === "note" || n.targetType === "task" || n.targetType === "automation" || n.targetType === "session");
            const _isApproval = false;
            const onClick = targetable
              ? () => {
                  if (n.targetType === "note") revealNote(setView, n.targetId!);
                  else if (n.targetType === "task") revealCard(setView, n.targetId!);
                  else if (n.targetType === "automation") setView("automations");
                  // Chat sessions are `chat-<threadId>`: open the thread in the chat panel.
                  else if (n.targetType === "session") {
                    const id = n.targetId!;
                    if (id.startsWith("chat-")) { openSession(id.slice("chat-".length), "chat"); const st = useCairnStore.getState(); if (!st.chatOpen) st.toggleChat(); }
                    else void openCodingSession(id, { reveal: true });
                  }
                  void markNotificationRead(n.id);
                }
              : undefined;
            return (
              <div
                key={n.id}
                onClick={onClick}
                role={targetable ? "button" : undefined}
                tabIndex={targetable ? 0 : undefined}
                onKeyDown={targetable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick?.(); } } : undefined}
                className={cn(
                  "flex items-start gap-2.5 px-3 py-2 text-left",
                  targetable ? "cursor-pointer hover:bg-[var(--surface-2)]" : "",
                  n.read ? "opacity-60" : "bg-[color-mix(in_srgb,var(--accent)_6%,transparent)]"
                )}
              >
                <div className="mt-0.5 shrink-0">{toolIcon(n.tool)}</div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-medium text-[var(--text-primary)] truncate">{n.title}</span>
                    {targetable && <ExternalLink size={10} className="shrink-0 text-[var(--text-tertiary)]" />}
                    <span className="text-2xs text-[var(--text-tertiary)] ml-auto shrink-0">{formatRelative(n.createdAt, { suffix: false, absoluteAfterDays: 30 })}</span>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5 break-words line-clamp-2">{n.body}</p>
                </div>
                {!n.read && (
                  <Tooltip content="Dismiss">
                    <Button variant="ghost" size="icon" className="shrink-0" onClick={(e) => { e.stopPropagation(); void markNotificationRead(n.id); }}>
                      <Check size={12} />
                    </Button>
                  </Tooltip>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 px-2 py-1.5 border-t border-[var(--border-subtle)]">
        <Tooltip content="Remove all notifications">
          <Button variant="ghost" size="xs" onClick={() => void clearNotifications()} disabled={notifications.length === 0}>
            <Trash2 size={11} className="mr-1 text-[var(--text-tertiary)]" /> Clear all
          </Button>
        </Tooltip>
        <button type="button" onClick={onClose} className="text-2xs text-[var(--text-tertiary)] hover:text-[var(--text-primary)]">Close</button>
      </div>
    </div>
  );
}
