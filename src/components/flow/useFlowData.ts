"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useEdgesState, useNodesState, type Edge, type FitViewOptions, type Node } from "@xyflow/react";
import { flowClient } from "@/lib/ipc/flow";
import { IpcUnavailableError, reportIpcError } from "@/lib/ipc/client";
import { onChangeFeed, feedTouches } from "@/store/change-feed";
import { flowNodeToRF, flowEdgeToRF } from "./flow-utils";

/** Room round the flow when fitting it to the view (React Flow 13 reads a bare number as pixels). */
export const FIT_PADDING = "12%";

/** Tables whose external changes should reload the open flow. */
const FLOW_TABLES = ["idea_flows", "idea_flow_nodes", "idea_flow_edges", "notes", "task_cards"] as const;

interface FlowDataOptions {
  activeProjectId: string | null;
  fitView: (opts?: FitViewOptions) => unknown;
}

/**
 * React Flow state for the Idea Flow plus its DB sync: initial load, change-feed
 * reloads, and the "suppress reload for our own writes" window every mutating
 * handler opens. `nodesRef` is kept in sync synchronously so drag handlers read
 * the latest nodes without a render cycle delay.
 */
export function useFlowData({ activeProjectId, fitView }: FlowDataOptions) {
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [loading, setLoading] = useState(true);

  // Ref to current nodes so resize handler can read them without stale closure
  const nodesRef = useRef<Node[]>([]);
  // Suppress reloads triggered by our own DB writes so they don't
  // reset React Flow state mid-interaction (e.g. during a connection drag).
  const suppressReloadRef = useRef(false);
  const suppressReloadTimer = useRef<ReturnType<typeof setTimeout>>(null);

  const suppressReload = useCallback((ms = 1500) => {
    suppressReloadRef.current = true;
    if (suppressReloadTimer.current) clearTimeout(suppressReloadTimer.current);
    suppressReloadTimer.current = setTimeout(() => {
      suppressReloadRef.current = false;
    }, ms);
  }, []);

  // Keep nodesRef in sync synchronously (useLayoutEffect) so drag handlers
  // always read the latest nodes without a render cycle delay.
  useLayoutEffect(() => { nodesRef.current = nodes; }, [nodes]);

  const loadFlow = useCallback(async (isInitial = false) => {
    if (!activeProjectId) return;
    if (isInitial) setLoading(true);
    try {
      const flow = await flowClient.get(activeProjectId);
      // Groups must come before their children in the array for React Flow to parent correctly
      const sorted = [
        ...flow.nodes.filter((n) => n.type === "group"),
        ...flow.nodes.filter((n) => n.type !== "group"),
      ];
      const incoming = sorted.map(flowNodeToRF);

      if (isInitial) {
        // First load: replace everything and fit the viewport
        setNodes(incoming);
        setEdges(flow.edges.map(flowEdgeToRF));
        // Fit after React Flow has measured nodes (next frame)
        setTimeout(() => fitView({ padding: FIT_PADDING, duration: 200 }), 50);
      } else {
        // Subsequent loads (MCP/AI writes): merge positions to avoid viewport reset.
        // Update existing nodes' data in-place; add new nodes; remove deleted ones.
        setNodes((current) => {
          const currentMap = new Map(current.map((n) => [n.id, n]));
          return incoming.map((n) => {
            const existing = currentMap.get(n.id);
            return existing ? { ...n, position: existing.position } : n;
          });
        });
        setEdges(flow.edges.map(flowEdgeToRF));
      }
    } catch (err) {
      // Background reloads (change feed, after an edit) retry on the next
      // change; only a failed first load is worth a toast.
      if (isInitial) reportIpcError(err, "Couldn't load the Idea Flow");
      else if (!(err instanceof IpcUnavailableError)) console.error("[flow] reload failed", err);
    } finally {
      if (isInitial) setLoading(false);
    }
  }, [activeProjectId, setNodes, setEdges, fitView]);

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { loadFlow(true); }, [loadFlow]);

  // Clear the suppress-reload timer on unmount to avoid setting state on a stale ref.
  useEffect(() => {
    return () => { if (suppressReloadTimer.current) clearTimeout(suppressReloadTimer.current); };
  }, []);

  // Re-load on external (MCP/AI/sync/other-window) changes to flow data — but
  // NOT on our own writes. The change feed attributes writes per window, so
  // own drags/edits never reload mid-interaction; the store already clears the
  // undo stack for external changes. Flow nodes can show note/card titles, so
  // those tables count too.
  useEffect(() => {
    return onChangeFeed((e) => {
      if (suppressReloadRef.current) return;
      if (feedTouches(e, FLOW_TABLES, /* external */ true)) loadFlow(false);
    });
  }, [loadFlow]);

  return {
    nodes, setNodes, onNodesChange,
    edges, setEdges, onEdgesChange,
    loading, nodesRef,
    suppressReload, suppressReloadRef,
    loadFlow,
  };
}
