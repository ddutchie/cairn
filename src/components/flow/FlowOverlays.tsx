"use client";

import { Background, BackgroundVariant, Controls, MiniMap, Panel, type Node } from "@xyflow/react";
import { Plus, LayoutDashboard, Lightbulb } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown";
import { EmptyState } from "@/components/ui/empty-state";
import { Tooltip } from "@/components/ui/tooltip";
import type { IdeaNodeType } from "@/types";
import { ADD_NODE_MENU } from "./flow-utils";

/** Minimap node colour per node type (group colour comes from its data). */
function minimapNodeColor(node: Node): string {
  switch (node.type) {
    case "group": {
      const c = (node.data as Record<string, unknown>).color;
      if (c === "green")  return "color-mix(in srgb, var(--success) 35%, transparent)";
      if (c === "orange") return "color-mix(in srgb, var(--warning) 35%, transparent)";
      if (c === "red")    return "color-mix(in srgb, var(--danger) 35%, transparent)";
      return "var(--accent-dim)"; // accent + purple both use accent
    }
    case "idea":       return "var(--surface-2)";
    case "note_ref":   return "color-mix(in srgb, var(--info) 40%, transparent)";
    case "task_ref":   return "color-mix(in srgb, var(--success) 40%, transparent)";
    case "url":        return "color-mix(in srgb, var(--warning) 40%, transparent)";
    case "ai_summary": return "color-mix(in srgb, var(--accent) 35%, transparent)";
    default:           return "var(--surface-2)";
  }
}

interface FlowOverlaysProps {
  /** No nodes on the canvas yet. */
  empty: boolean;
  addNodeMenu: typeof ADD_NODE_MENU;
  onAddNode: (type: IdeaNodeType) => void;
  onAutoLayout: () => void;
  isTouchDevice: boolean;
}

/** Background, controls, minimap, the empty state and the top-right toolbar. */
export function FlowOverlays({ empty, addNodeMenu, onAddNode, onAutoLayout, isTouchDevice }: FlowOverlaysProps) {
  return (
    <>
      <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--border)" />
      <Controls style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 }} />
      {!isTouchDevice && (
        <MiniMap
          style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, overflow: "hidden" }}
          nodeColor={minimapNodeColor}
          nodeStrokeWidth={0}
          maskColor="color-mix(in srgb, var(--text-primary) 6%, transparent)"
        />
      )}

      {empty && (
        <Panel position="top-center">
          <div className="px-6 py-5 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-elev-1 pointer-events-none">
            <EmptyState
              icon={Lightbulb}
              title="Your Idea Flow is empty"
              description="Double-click the canvas or use “Add node” to start capturing ideas."
            />
          </div>
        </Panel>
      )}

      <Panel position="top-right">
        <div className="flex items-center gap-2">
          <Tooltip content="Auto-arrange nodes">
            <button
              onClick={onAutoLayout}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium shadow-elev-1 bg-[var(--surface)] border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--muted)] transition-colors"
            >
              <LayoutDashboard size={13} />
              Arrange
            </button>
          </Tooltip>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="accent" size="sm">
              <Plus size={13} />
              Add node
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-[10rem]">
            {addNodeMenu.map(({ type, label, icon: Icon }) => (
              <DropdownMenuItem key={type} onSelect={() => onAddNode(type)}>
                <Icon size={12} className="text-[var(--text-tertiary)]" />
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        </div>
      </Panel>
    </>
  );
}
