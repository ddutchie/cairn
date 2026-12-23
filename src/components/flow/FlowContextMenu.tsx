"use client";

import { useReactFlow, type Edge, type Node } from "@xyflow/react";
import { Pencil, Copy, Trash2, ExternalLink, Maximize, LayoutDashboard, Unlink } from "lucide-react";
import {
  ContextMenuContent, ContextMenuItem, ContextMenuLabel,
  ContextMenuSeparator, CONTEXT_MENU_DANGER,
} from "@/components/ui/context-menu";
import { revealNote, revealCard } from "@/lib/events";
import type { IdeaNodeType } from "@/types";
import { ADD_NODE_MENU } from "./flow-utils";

export type FlowMenuTarget =
  | { kind: "pane" }
  | { kind: "node"; node: Node }
  | { kind: "edge"; edge: Edge };

/** The store's setView, as accepted by the reveal helpers. */
export type FlowViewSetter = Parameters<typeof revealNote>[0];

interface FlowContextMenuProps {
  menuTarget: FlowMenuTarget;
  addNodeMenu: typeof ADD_NODE_MENU;
  /** Add a node of this type at the last right-clicked point. */
  onAddNodeAtPoint: (type: IdeaNodeType) => void;
  onAutoLayout: () => void;
  onEditNode: (node: Node) => void;
  onDuplicateNode: (node: Node) => void;
  setView: FlowViewSetter;
}

/** Right-click menu for the pane, a node or an edge. */
export function FlowContextMenu({
  menuTarget,
  addNodeMenu,
  onAddNodeAtPoint,
  onAutoLayout,
  onEditNode,
  onDuplicateNode,
  setView,
}: FlowContextMenuProps) {
  const { deleteElements, fitView } = useReactFlow();
  return (
    <ContextMenuContent className="min-w-[180px]">
      {menuTarget.kind === "pane" && (
        <>
          <ContextMenuLabel>Add node</ContextMenuLabel>
          {addNodeMenu.map(({ type, label, icon: Icon }) => (
            <ContextMenuItem key={type} onSelect={() => onAddNodeAtPoint(type)}>
              <Icon size={13} /> {label}
            </ContextMenuItem>
          ))}
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => fitView({ duration: 250 })}>
            <Maximize size={13} /> Fit view
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => void onAutoLayout()}>
            <LayoutDashboard size={13} /> Auto-arrange
          </ContextMenuItem>
        </>
      )}
      {menuTarget.kind === "node" && (() => {
        const node = menuTarget.node;
        const data = node.data as Record<string, unknown>;
        const isGroup = node.type === "group";
        return (
          <>
            {!isGroup && (
              <ContextMenuItem onSelect={() => onEditNode(node)}>
                <Pencil size={13} /> Edit
              </ContextMenuItem>
            )}
            {node.type === "note_ref" && typeof data.noteId === "string" && (
              <ContextMenuItem onSelect={() => revealNote(setView, data.noteId as string)}>
                <ExternalLink size={13} /> Open note
              </ContextMenuItem>
            )}
            {node.type === "task_ref" && typeof data.cardId === "string" && (
              <ContextMenuItem onSelect={() => revealCard(setView, data.cardId as string)}>
                <ExternalLink size={13} /> Open card
              </ContextMenuItem>
            )}
            {node.type === "url" && typeof data.url === "string" && data.url && (
              <ContextMenuItem onSelect={() => void navigator.clipboard.writeText(data.url as string)}>
                <Copy size={13} /> Copy URL
              </ContextMenuItem>
            )}
            {!isGroup && (
              <ContextMenuItem onSelect={() => onDuplicateNode(node)}>
                <Copy size={13} /> Duplicate
              </ContextMenuItem>
            )}
            <ContextMenuSeparator />
            <ContextMenuItem
              onSelect={() => void deleteElements({ nodes: [{ id: node.id }] })}
              className={CONTEXT_MENU_DANGER}
            >
              <Trash2 size={13} /> {isGroup ? "Delete group" : "Delete node"}
            </ContextMenuItem>
          </>
        );
      })()}
      {menuTarget.kind === "edge" && (
        <ContextMenuItem
          onSelect={() => void deleteElements({ edges: [{ id: menuTarget.edge.id }] })}
          className={CONTEXT_MENU_DANGER}
        >
          <Unlink size={13} /> Delete connection
        </ContextMenuItem>
      )}
    </ContextMenuContent>
  );
}
