"use client";

import { useEffect, useState } from "react";
import { Check, Wrench } from "lucide-react";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import { cn } from "@/lib/utils";
import { ConnectorLogo } from "@/components/settings/tools/ConnectorLogo";
import { useCommunityConnectorMap } from "@/components/chat/chat-panel/connector-context";
import { Tooltip } from "@/components/ui/tooltip";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { ToolType } from "@/types";

export function HeaderToolIcons({ projectId, workspaceId }: { projectId: string; workspaceId: string }) {
  const { mcpServers, customServices, toolAttachments, fetchTools, fetchToolAttachments, setToolAttachment, clearToolAttachment } =
    useCairnStore(
      useShallow((s) => ({
        mcpServers: s.mcpServers,
        customServices: s.customServices,
        toolAttachments: s.toolAttachments,
        fetchTools: s.fetchTools,
        fetchToolAttachments: s.fetchToolAttachments,
        setToolAttachment: s.setToolAttachment,
        clearToolAttachment: s.clearToolAttachment,
      })),
    );
  const connectorMap = useCommunityConnectorMap();
  // Display order: connectors that are on come first, so the visible chips show
  // what this project actually uses and "+N" holds the rest. The order is taken
  // when the row loads (or the popover closes), not on every toggle, so a chip
  // never jumps out from under the pointer.
  const [orderKey, setOrderKey] = useState("");
  const [order, setOrder] = useState<string[]>([]);

  useEffect(() => {
    if (workspaceId) void fetchTools(workspaceId);
  }, [workspaceId, fetchTools]);
  // Which project's attachments have finished loading. Tracked apart from
  // whether it has any rows, so the first toggle doesn't count as "loaded".
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!projectId) return;
    let live = true;
    void Promise.resolve(fetchToolAttachments(projectId)).finally(() => { if (live) setLoadedFor(projectId); });
    return () => { live = false; };
  }, [projectId, fetchToolAttachments]);

  const enabledMcp = mcpServers.filter((s) => s.enabled);
  const enabledSvc = customServices.filter((s) => s.enabled);

  const isAttached = (toolType: ToolType, toolId: string) =>
    toolAttachments.some((a) => a.projectId === projectId && a.toolType === toolType && a.toolId === toolId && a.enabled);
  const toggle = (toolType: ToolType, toolId: string, on: boolean) => {
    if (on) setToolAttachment(projectId, toolType, toolId, true);
    else clearToolAttachment(projectId, toolType, toolId);
  };

  const listed: Array<{ key: string; name: string; kind: "mcp" | "service"; id: string; connectorKey: string }> = [
    ...enabledMcp.map((s) => ({ key: `mcp-${s.id}`, name: s.name, kind: "mcp" as const, id: s.id, connectorKey: `mcp__${s.id}__` })),
    ...enabledSvc.map((s) => ({ key: `svc-${s.id}`, name: s.name, kind: "service" as const, id: s.id, connectorKey: `svc__${s.id}__` })),
  ];
  const attachmentsLoaded = loadedFor === projectId;
  const sortedKeys = () => [...listed]
    .sort((a, b) => Number(isAttached(b.kind, b.id)) - Number(isAttached(a.kind, a.id)))
    .map((it) => it.key);
  // Re-sort when the project, the set of connectors, or the first load of this
  // project's attachments changes (adjusting state during render, not an effect).
  const nextOrderKey = `${projectId}|${attachmentsLoaded}|${listed.map((it) => it.key).join(",")}`;
  if (nextOrderKey !== orderKey) {
    setOrderKey(nextOrderKey);
    setOrder(sortedKeys());
  }
  if (listed.length === 0) return null;
  const rank = new Map(order.map((k, i) => [k, i]));
  const items = [...listed].sort((a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity));

  const enabledCount = items.filter((it) => isAttached(it.kind, it.id)).length;
  const setAll = (on: boolean) => {
    for (const it of items) if (isAttached(it.kind, it.id) !== on) toggle(it.kind, it.id, on);
  };
  // Six chips, or seven when that shows everything (a "+1" chip is no saving).
  const VISIBLE = items.length === 7 ? 7 : 6;
  const hidden = items.slice(VISIBLE);
  const hiddenOn = hidden.filter((it) => isAttached(it.kind, it.id)).length;

  return (
    <span className="inline-flex items-center gap-1.5 flex-wrap">
      <span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-tertiary)]">
        <Wrench size={10} /> Tools
        <span className="font-normal">· {enabledCount} on</span>
      </span>
      <span className="flex items-center gap-1">
        {items.slice(0, VISIBLE).map((it) => {
          const attached = isAttached(it.kind, it.id);
          const meta = connectorMap[it.connectorKey];
          return (
            <Tooltip key={it.key} content={it.name}>
              {/* eslint-disable-next-line cairn/icon-button-label -- round connector logo chips, not icon buttons */}
              <button aria-label={it.name}
                type="button"
                onClick={() => toggle(it.kind, it.id, !attached)}
                aria-pressed={attached}
                className={cn(
                  "w-7 h-7 rounded-full grid place-items-center border transition-all",
                  attached
                    ? "bg-[var(--accent-dim)] border-[var(--accent)] shadow-elev-1 ring-1 ring-[var(--accent)]/30"
                    : "bg-[var(--surface)] border-[var(--border)] hover:border-[var(--muted)] hover:bg-[var(--surface-2)]",
                )}
              >
                <ConnectorLogo iconSvg={meta?.iconSvg} kind={it.kind} color={meta?.brandColor} size={16} />
              </button>
            </Tooltip>
          );
        })}
        {items.length > VISIBLE && (
          <Popover onOpenChange={(open) => { if (!open) setOrder(sortedKeys()); }}>
            <Tooltip content={hiddenOn > 0 ? `${hidden.length} more, ${hiddenOn} on` : `${hidden.length} more, all off`}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-label={`All tools: ${hidden.length} more, ${hiddenOn} on`}
                  className={cn(
                    "h-7 min-w-7 px-2 rounded-full border text-xs transition-all inline-flex items-center gap-1",
                    hiddenOn > 0
                      ? "bg-[var(--accent-dim)] border-[var(--accent)] text-[var(--accent)]"
                      : "bg-[var(--surface)] border-[var(--border)] text-[var(--text-secondary)] hover:border-[var(--muted)] hover:bg-[var(--surface-2)]",
                  )}
                >
                  +{hidden.length}
                  {hiddenOn > 0 && <span className="text-2xs opacity-80">· {hiddenOn} on</span>}
                </button>
              </PopoverTrigger>
            </Tooltip>
            <PopoverContent aria-label="All tools" className="w-64 p-1.5">
              <div className="flex items-center justify-between gap-2 px-1.5 pb-1.5 mb-1 border-b border-[var(--border)]">
                <span className="text-xs text-[var(--text-tertiary)]">
                  {enabledCount} of {items.length} enabled
                </span>
                <span className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={enabledCount === items.length}
                    onClick={() => setAll(true)}
                    className="px-1.5 py-0.5 rounded text-xs text-[var(--accent)] hover:bg-[var(--surface-2)] disabled:opacity-40 disabled:pointer-events-none"
                  >
                    Enable all
                  </button>
                  <button
                    type="button"
                    disabled={enabledCount === 0}
                    onClick={() => setAll(false)}
                    className="px-1.5 py-0.5 rounded text-xs text-[var(--text-secondary)] hover:bg-[var(--surface-2)] disabled:opacity-40 disabled:pointer-events-none"
                  >
                    Disable all
                  </button>
                </span>
              </div>
              <div className="max-h-72 overflow-y-auto">
                {items.map((it) => {
                  const attached = isAttached(it.kind, it.id);
                  const meta = connectorMap[it.connectorKey];
                  return (
                    <button
                      key={it.key}
                      type="button"
                      aria-pressed={attached}
                      onClick={() => toggle(it.kind, it.id, !attached)}
                      className="w-full flex items-center gap-2 px-1.5 py-1 rounded text-sm text-left text-[var(--text-primary)] hover:bg-[var(--surface-2)]"
                    >
                      <ConnectorLogo iconSvg={meta?.iconSvg} kind={it.kind} color={meta?.brandColor} size={14} />
                      <span className="flex-1 truncate" title={it.name}>{it.name}</span>
                      {attached && <Check size={12} className="text-[var(--accent)]" />}
                    </button>
                  );
                })}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </span>
    </span>
  );
}
