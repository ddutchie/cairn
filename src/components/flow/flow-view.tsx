"use client";

import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { flushSync } from "react-dom";
import {
  ReactFlow,
  addEdge,
  useReactFlow,
  ReactFlowProvider,
  ConnectionLineType,
  type Connection,
  type Edge,
  type Node,
  type NodeMouseHandler,
  type NodeChangeset,
} from "@xyflow/react";

import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { cardsClient } from "@/lib/ipc/board";
import { hasElectron, reportIpcError } from "@/lib/ipc/client";
import { useCairnStore } from "@/store";
import { useShallow } from "zustand/react/shallow";
import type { IdeaNodeType } from "@/types";
import { flowClient, persistFlow } from "@/lib/ipc/flow";
import { id as newId } from "@/lib/utils";
import { historyManager, flowHandlers } from "@/lib/history";
import {
  makeAddNodeCmd,
  makeUpdateNodeCmd,
  makeDeleteNodeCmd,
  makeDeleteGroupCmd,
  makeAddEdgeCmd,
  makeDeleteEdgeCmd,
  makeMoveNodeCmd,
  makeResizeGroupCmd,
  makeAutoLayoutCmd,
  makePromoteToTaskCmd,
} from "@/lib/commands/flow-commands";
import { NodeEditModal } from "./NodeEditModal";
import { applyDagreLayout } from "@/lib/flow-layout";
import {
  NODE_TYPES, EDGE_TYPES, DEFAULT_EDGE_OPTIONS, CONNECTION_LINE_STYLE,
  defaultData, ADD_NODE_MENU, computeGroupAssignments,
} from "./flow-utils";
import { useFlowData, FIT_PADDING } from "./useFlowData";
import { FlowOverlays } from "./FlowOverlays";
import { FlowContextMenu, type FlowMenuTarget } from "./FlowContextMenu";

// ── Component ─────────────────────────────────────────────────────────────────

export function IdeaFlowView() {
  return (
    <ReactFlowProvider>
      <IdeaFlowCanvas />
    </ReactFlowProvider>
  );
}

function IdeaFlowCanvas() {
  const { activeProjectId, columns, activeWorkspaceId, aiConfig } = useCairnStore(useShallow((s) => ({
    activeProjectId:   s.activeProjectId,
    columns:           s.columns,
    activeWorkspaceId: s.activeWorkspaceId,
    aiConfig:          s.aiConfig,
  })));
  const aiEnabled = aiConfig.aiEnabled ?? true;
  const addNodeMenu = ADD_NODE_MENU.filter((n) => n.type !== "ai_summary" || aiEnabled);
  const { fitView, screenToFlowPosition, getInternalNode } = useReactFlow();

  const {
    nodes, setNodes, onNodesChange,
    edges, setEdges, onEdgesChange,
    loading, nodesRef,
    suppressReload, suppressReloadRef,
    loadFlow,
  } = useFlowData({ activeProjectId, fitView });

  // Detect touch device for mobile-specific interactions
  const isTouchDevice = typeof navigator !== "undefined" && navigator.maxTouchPoints > 0;
  const setView = useCairnStore((s) => s.setView);

  // Context menu (Radix): what was right-clicked + where, in screen coords.
  // Touch long-press is handled by Radix itself, so no manual timer.
  const [menuTarget, setMenuTarget] = useState<FlowMenuTarget>({ kind: "pane" });
  const menuPointRef = useRef({ x: 0, y: 0 });

  const [editTarget, setEditTarget] = useState<{
    nodeId: string; type: IdeaNodeType; data: Record<string, unknown>;
  } | null>(null);

  // Debounce group-resize DB writes so we don't hammer SQLite on every pixel change
  const resizeTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  // Capture position/parentId at drag start for undo
  const dragStartStateRef = useRef<{ position: { x: number; y: number }; parentId: string | undefined } | null>(null);

  // Register flowHandlers so undo/redo commands can patch local React Flow
  // state without a full DB reload (no flicker).
  useEffect(() => {
    flowHandlers.addNode    = (node) => setNodes((ns) => [...ns.filter((n) => n.id !== node.id), node]);
    flowHandlers.removeNode = (id)   => setNodes((ns) => ns.filter((n) => n.id !== id));
    flowHandlers.updateNode = (id, data) =>
      setNodes((ns) => ns.map((n) => n.id === id ? { ...n, data: { ...n.data, ...data } } : n));
    flowHandlers.moveNode   = (id, position, parentId) =>
      setNodes((ns) => ns.map((n) => n.id === id ? {
        ...n,
        position,
        parentId: parentId ?? undefined,
        extent: parentId ? ("parent" as const) : undefined,
      } : n));
    flowHandlers.resizeNode = (id, width, height) =>
      setNodes((ns) => ns.map((n) => n.id === id ? {
        ...n,
        style: { ...n.style, width, height },
      } : n));
    flowHandlers.addEdge    = (edge) => setEdges((es) => [...es.filter((e) => e.id !== edge.id), edge]);
    flowHandlers.removeEdge = (id)   => setEdges((es) => es.filter((e) => e.id !== id));
    return () => {
      flowHandlers.addNode    = null;
      flowHandlers.removeNode = null;
      flowHandlers.updateNode = null;
      flowHandlers.moveNode   = null;
      flowHandlers.resizeNode = null;
      flowHandlers.addEdge    = null;
      flowHandlers.removeEdge = null;
    };
  }, [setNodes, setEdges]);

  // Close add-menu on outside click

  // ── Connect ───────────────────────────────────────────────────

  const onConnect = useCallback(
    async (params: Connection) => {
      if (!activeProjectId) return;
      suppressReload();
      let edgeId = `${params.source}-${params.target}`;
      try {
        edgeId = (await flowClient.createEdge({
          projectId: activeProjectId,
          sourceNodeId: params.source,
          targetNodeId: params.target,
        })).id;
      } catch (err) {
        reportIpcError(err, "Couldn't connect the nodes");
        return;
      }
      const rfEdge: Edge = { id: edgeId, source: params.source!, target: params.target!, type: "flow" };
      setEdges((eds) => addEdge({ ...rfEdge }, eds));
      historyManager.push(makeAddEdgeCmd(rfEdge, activeProjectId));
    },
    [setEdges, activeProjectId, suppressReload],
  );

  // ── Apply group membership changes ───────────────────────────

  const applyGroupMembership = useCallback((currentNodes: Node[], forcedNodeId?: string) => {
    const changes = computeGroupAssignments(currentNodes);

    // If a node was forced-cleared (dragged node with parentId stripped in currentNodes),
    // but computeGroupAssignments emitted no change (newParentId===null===currentParentId),
    // we must still apply the currentNodes snapshot for that node so its parentId/position
    // are written into React state.
    const changedByCompute = new Set(changes.map((c) => c.nodeId));
    const forcedNode = forcedNodeId ? currentNodes.find((n) => n.id === forcedNodeId) : undefined;

    suppressReload();
    // flushSync ensures React commits the state update synchronously so that
    // nodesRef is up-to-date before any subsequent drag handler fires.
    flushSync(() => setNodes((ns) => {
      const changeMap = new Map(changes.map((c) => [c.nodeId, c]));
      const updated = ns.map((n) => {
        const c = changeMap.get(n.id);
        if (c) {
          return {
            ...n,
            parentId: c.parentId ?? undefined,
            extent: c.parentId ? ("parent" as const) : undefined,
            position: { x: c.x, y: c.y },
          };
        }
        // Force-apply the dragged node's cleared parentId + absolute position
        // even when computeGroupAssignments emitted no change (null→null case).
        if (forcedNode && n.id === forcedNodeId && !changedByCompute.has(n.id)) {
          return {
            ...n,
            parentId: forcedNode.parentId ?? undefined,
            extent: forcedNode.parentId ? ("parent" as const) : undefined,
            position: forcedNode.position,
          };
        }
        // Sync position from currentNodes for the dragged node (no membership change)
        const cur = currentNodes.find((cn) => cn.id === n.id);
        if (cur && cur.position !== n.position) {
          return { ...n, position: cur.position, extent: n.parentId ? ("parent" as const) : undefined };
        }
        return n;
      });
      // Re-sort: groups must come before children
      return [
        ...updated.filter((n) => n.type === "group"),
        ...updated.filter((n) => n.type !== "group"),
      ];
    }));



    // Persist membership changes
    for (const change of changes) {
      persistFlow(flowClient.updateNode(change.nodeId, {
        x: change.x,
        y: change.y,
        parentId: change.parentId ?? null,
      }));
    }
    // Persist the forced node (dragged node leaving a group with no membership change detected)
    if (forcedNode && !changedByCompute.has(forcedNode.id)) {
      persistFlow(flowClient.updateNode(forcedNode.id, {
        x: forcedNode.position.x,
        y: forcedNode.position.y,
        parentId: forcedNode.parentId ?? null,
      }));
    }
    // Persist position for nodes that didn't change membership but were in currentNodes
    // (the dragged node when it stays in the same group or stays ungrouped)
    const changedIds = new Set(changes.map((c) => c.nodeId));
    for (const n of currentNodes) {
      if (!changedIds.has(n.id) && n.id !== forcedNodeId && n.type !== "group") {
        const orig = nodesRef.current.find((o) => o.id === n.id);
        if (orig && (orig.position.x !== n.position.x || orig.position.y !== n.position.y)) {
          persistFlow(flowClient.updateNode(n.id, { x: n.position.x, y: n.position.y }));
        }
      }
    }
  }, [setNodes, nodesRef, suppressReload]);

  // ── Node drag stop — persist position + resolve group membership ──

  const onNodeDragStart = useCallback((_: unknown, node: Node) => {
    // Snapshot position and parentId before the drag for undo
    const internal = getInternalNode(node.id);
    dragStartStateRef.current = {
      position: internal?.internals?.positionAbsolute ?? node.position,
      parentId: node.parentId,
    };
    setNodes((ns) => ns.map((n) => n.id === node.id ? { ...n, extent: undefined } : n));
  }, [setNodes, getInternalNode]);

  const onNodeDragStop = useCallback((_: unknown, node: Node) => {
    suppressReload();

    // Use positionAbsolute from RF internals — this is always canvas-space
    // regardless of whether the node has a parentId or extent set.
    const internal = getInternalNode(node.id);
    const absolutePos = internal?.internals?.positionAbsolute ?? node.position;

    // Build current snapshot with the dragged node at its absolute position,
    // parentId cleared so computeGroupAssignments can re-assign from scratch.
    const current = nodesRef.current.map((n) =>
      n.id === node.id
        ? { ...n, position: absolutePos, parentId: undefined, extent: undefined }
        : n
    );

    applyGroupMembership(current, node.id);

    // Push undo command for the position change
    const prevState = dragStartStateRef.current;
    if (prevState) {
      const afterNode = nodesRef.current.find((n) => n.id === node.id);
      const newPos = afterNode?.position ?? absolutePos;
      const newParentId = afterNode?.parentId;
      // Only push if position or parentId actually changed
      if (
        prevState.position.x !== newPos.x ||
        prevState.position.y !== newPos.y ||
        prevState.parentId !== newParentId
      ) {
        historyManager.push(makeMoveNodeCmd(
          node.id,
          prevState.position, prevState.parentId,
          newPos, newParentId,
        ));
      }
      dragStartStateRef.current = null;
    }
  }, [applyGroupMembership, getInternalNode, suppressReload, nodesRef]);

  // ── Handle nodes change — intercept resize to persist size + resolve membership ──

  const handleNodesChange = useCallback((changes: NodeChangeset<Node>) => {
    // Read the batch before React Flow applies it (v13 passes a changeset, not an array).
    const list = changes.toArray();
    onNodesChange(changes);
    for (const change of list) {
      if (change.type === "dimensions" && change.resizing === false) {
        const { id, dimensions } = change;
        if (!dimensions) continue;
        const existing = resizeTimers.current.get(id);
        if (existing) clearTimeout(existing);
        // Capture size before resize for undo (read from current RF node state)
        const nodeBeforeResize = nodesRef.current.find((n) => n.id === id);
        const prevWidth  = (nodeBeforeResize?.style?.width  as number | undefined) ?? 320;
        const prevHeight = (nodeBeforeResize?.style?.height as number | undefined) ?? 200;
        const timer = setTimeout(() => {
          suppressReload();
          persistFlow(flowClient.updateNode(id, { width: dimensions.width, height: dimensions.height }));
          resizeTimers.current.delete(id);
          historyManager.push(makeResizeGroupCmd(id, prevWidth, prevHeight, dimensions.width, dimensions.height));
          // Check if resize caused nodes to fall inside/outside this group
          applyGroupMembership(nodesRef.current);
        }, 200);
        resizeTimers.current.set(id, timer);
      }
    }
  }, [onNodesChange, applyGroupMembership, suppressReload, nodesRef]);

  // ── Deletions — persist to DB ─────────────────────────────────

  const onEdgesDelete = useCallback((deleted: Edge[]) => {
    suppressReload();
    deleted.forEach((e) => {
      persistFlow(flowClient.deleteEdge(e.id));
      historyManager.push(makeDeleteEdgeCmd(e, activeProjectId ?? ""));
    });
  }, [activeProjectId, suppressReload]);

  const onNodesDelete = useCallback((deleted: Node[]) => {
    suppressReload(1500);

    const deletedGroups = deleted.filter((n) => n.type === "group");
    const deletedNonGroups = deleted.filter((n) => n.type !== "group");

    // For each deleted group, push a compound command covering the group + its
    // children (React Flow deletes children automatically when a group is removed).
    for (const group of deletedGroups) {
      const children = deletedNonGroups.filter((n) => n.parentId === group.id);
      // parent_id is ON DELETE SET NULL, so delete children explicitly before group
      for (const child of children) {
        persistFlow(flowClient.deleteNode(child.id));
      }
      persistFlow(flowClient.deleteNode(group.id));
      historyManager.push(makeDeleteGroupCmd(group, children, activeProjectId ?? ""));
    }

    // Non-group nodes not parented to a deleted group get individual commands.
    const deletedGroupIds = new Set(deletedGroups.map((g) => g.id));
    for (const n of deletedNonGroups) {
      if (deletedGroupIds.has(n.parentId ?? "")) continue; // handled by group cmd
      persistFlow(flowClient.deleteNode(n.id));
      historyManager.push(makeDeleteNodeCmd(n, activeProjectId ?? ""));
    }
  }, [activeProjectId, suppressReload]);

  // ── Double-click node → edit ──────────────────────────────────

  const onNodeDoubleClick: NodeMouseHandler = useCallback((_e, node) => {
    // Group nodes are not editable via modal
    if (node.type === "group") return;
    setEditTarget({ nodeId: node.id, type: node.type as IdeaNodeType, data: node.data as Record<string, unknown> });
  }, [setEditTarget]);

  // ── Context menu ──────────────────────────────────────────────
  // Radix opens the menu from the wrapper's contextmenu event; these handlers
  // (fired first by React Flow) only record which target the menu is for.

  const onNodeContextMenu: NodeMouseHandler = useCallback((_e, node) => {
    setMenuTarget({ kind: "node", node });
  }, []);

  const onEdgeContextMenu = useCallback((_e: React.MouseEvent, edge: Edge) => {
    setMenuTarget({ kind: "edge", edge });
  }, []);

  const rememberMenuPoint = useCallback((e: React.MouseEvent | React.PointerEvent) => {
    menuPointRef.current = { x: e.clientX, y: e.clientY };
    setMenuTarget({ kind: "pane" });
  }, []);

  // ── Add node ──────────────────────────────────────────────────

  async function addNode(type: IdeaNodeType, x = 200, y = 200) {
    if (!activeProjectId) return;
    const data = defaultData(type);
    // Group nodes get a default size and render behind all other nodes
    const isGroup = type === "group";
    const width  = isGroup ? 320 : undefined;
    const height = isGroup ? 200 : undefined;
    suppressReload();
    let created: { id: string };
    try {
      created = await flowClient.createNode({ projectId: activeProjectId, type, x, y, data, width, height });
    } catch (err) {
      reportIpcError(err, "Couldn't add the node");
      return;
    }
    const rfNode: Node = {
      id: created.id,
      type,
      position: { x, y },
      data,
      ...(isGroup ? { style: { width, height }, zIndex: -1 } : {}),
    };
    setNodes((ns) => [...ns, rfNode]);
    // Group nodes need no edit modal on creation
    if (type !== "group") {
      setEditTarget({ nodeId: created.id, type, data: data as Record<string, unknown> });
    }
    historyManager.push(makeAddNodeCmd(rfNode, activeProjectId));
  }

  async function duplicateNode(source: Node) {
    if (!activeProjectId || source.type === "group") return;
    const type = source.type as IdeaNodeType;
    // Drop callbacks injected by nodesWithCallbacks (e.g. onPromote): functions can't cross IPC.
    const data = Object.fromEntries(
      Object.entries(source.data as Record<string, unknown>).filter(([, v]) => typeof v !== "function"),
    ) as ReturnType<typeof defaultData>;
    // Grouped nodes store a position relative to their group; the copy is created
    // ungrouped, so it needs the absolute position.
    const origin = getInternalNode(source.id)?.internals.positionAbsolute ?? source.position;
    const x = origin.x + 32;
    const y = origin.y + 32;
    suppressReload();
    let created: { id: string };
    try {
      created = await flowClient.createNode({ projectId: activeProjectId, type, x, y, data });
    } catch (err) {
      reportIpcError(err, "Couldn't duplicate the node");
      return;
    }
    const rfNode: Node = { id: created.id, type, position: { x, y }, data };
    setNodes((ns) => [...ns, rfNode]);
    historyManager.push(makeAddNodeCmd(rfNode, activeProjectId));
  }

  // ── Save from edit modal ──────────────────────────────────────

  const handleEditSave = useCallback((nodeId: string, data: Record<string, unknown>) => {
    const node = nodes.find((n) => n.id === nodeId);
    const prevData = (node?.data ?? {}) as Record<string, unknown>;
    setNodes((ns) => ns.map((n) => n.id === nodeId ? { ...n, data } : n));
    suppressReload();
    persistFlow(flowClient.updateNode(nodeId, { data }));
    historyManager.push(makeUpdateNodeCmd(nodeId, prevData, data));
    // For ref nodes, reload after save to get resolved title/snippet
    if (node?.type === "note_ref" || node?.type === "task_ref") {
      suppressReloadRef.current = false;
      loadFlow(false);
    }
  }, [setNodes, nodes, loadFlow, suppressReload, suppressReloadRef]);

  // ── Auto-layout ───────────────────────────────────────────────

  const handleAutoLayout = useCallback(async () => {
    if (!activeProjectId) return;
    // Snapshot prev positions for undo
    const prevSnapshot = nodes.map((n) => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      width:  n.type === "group" ? (n.style?.width  as number | undefined) : undefined,
      height: n.type === "group" ? (n.style?.height as number | undefined) : undefined,
    }));
    const laidOut = applyDagreLayout(nodes, edges);
    setNodes(laidOut);
    suppressReload();
    // Persist positions and (for groups) updated sizes
    persistFlow(Promise.all(
      laidOut.map((n) => {
        const isGroup = n.type === "group";
        return flowClient.updateNode(n.id, {
          x: n.position.x,
          y: n.position.y,
          ...(isGroup ? {
            width:  (n.style?.width  as number) ?? undefined,
            height: (n.style?.height as number) ?? undefined,
          } : {}),
        });
      })
    ));
    const newSnapshot = laidOut.map((n) => ({
      id: n.id,
      x: n.position.x,
      y: n.position.y,
      width:  n.type === "group" ? (n.style?.width  as number | undefined) : undefined,
      height: n.type === "group" ? (n.style?.height as number | undefined) : undefined,
    }));
    historyManager.push(makeAutoLayoutCmd(prevSnapshot, newSnapshot, setNodes));
    setTimeout(() => fitView({ padding: FIT_PADDING, duration: 300 }), 50);
  }, [nodes, edges, activeProjectId, setNodes, fitView, suppressReload]);

  // ── Promote idea → task ───────────────────────────────────────

  const handlePromoteToTask = useCallback(async (nodeId: string) => {
    if (!activeProjectId || !activeWorkspaceId || !hasElectron()) return;
    const node = nodes.find((n) => n.id === nodeId);
    if (!node || node.type !== "idea") return;

    // Find first non-done column for this project
    const projectCols = columns
      .filter((c) => c.projectId === activeProjectId)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const targetCol = projectCols.find((c) => c.type !== "done") ?? projectCols[0];
    if (!targetCol) return;

    const title = (node.data as Record<string, unknown>).title as string || "New task";
    const body  = (node.data as Record<string, unknown>).body as string | undefined;

    suppressReload();

    // Snapshot edges connected to the old node before deleting it
    const connectedEdges = edges.filter((e) => e.source === nodeId || e.target === nodeId);
    const pos = node.position;

    let created: { id: string };
    let newNode: { id: string };
    try {
      // Create a new task card
      created = await cardsClient.create({
        id: newId(),
        projectId: activeProjectId,
        workspaceId: activeWorkspaceId,
        columnId: targetCol.id,
        title,
        description: body,
        priority: "medium",
      });

      // Delete the idea node (cascades its DB edges)
      await flowClient.deleteNode(nodeId);

      // Recreate as task_ref at the same position
      newNode = await flowClient.createNode({
        projectId: activeProjectId,
        type: "task_ref",
        x: pos.x,
        y: pos.y,
        data: { cardId: created.id },
      });

      // Re-create the edges that were deleted with the old node
      for (const e of connectedEdges) {
        const src = e.source === nodeId ? newNode.id : e.source;
        const tgt = e.target === nodeId ? newNode.id : e.target;
        await flowClient.createEdge({ projectId: activeProjectId, sourceNodeId: src, targetNodeId: tgt, label: e.label as string | undefined });
      }
    } catch (err) {
      reportIpcError(err, "Couldn't promote the idea to a task");
      // Part of it may have landed; resync the canvas with the DB.
      void loadFlow(false);
      return;
    }

    // Update React Flow state — replace the idea node with a task_ref node
    setNodes((ns) => {
      const filtered = ns.filter((n) => n.id !== nodeId);
      return [...filtered, {
        id: newNode.id,
        type: "task_ref",
        position: pos,
        data: {
          cardId: created.id,
          resolvedTitle: title,
          resolvedPriority: "medium",
          resolvedColumnName: targetCol.name,
        },
      }];
    });
    // Remap edges in React Flow state
    setEdges((es) => {
      const remapped = es
        .filter((e) => e.source !== nodeId && e.target !== nodeId)
        .concat(
          connectedEdges.map((e) => ({
            ...e,
            source: e.source === nodeId ? newNode.id : e.source,
            target: e.target === nodeId ? newNode.id : e.target,
          }))
        );
      return remapped;
    });

    // Push undo command
    const createdCard: import("@/types").TaskCard = {
      id: created.id,
      projectId: activeProjectId,
      workspaceId: activeWorkspaceId,
      columnId: targetCol.id,
      title,
      description: body,
      priority: "medium",
      tagIds: [],
      linkedNoteIds: [],
      blockedByIds: [],
      order: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      version: 0,
    };
    historyManager.push(makePromoteToTaskCmd(node, newNode.id, createdCard, connectedEdges, activeProjectId));
  }, [nodes, edges, setNodes, setEdges, activeProjectId, activeWorkspaceId, columns, loadFlow, suppressReload]);

  // Enrich idea nodes with the onPromote callback so IdeaNode can call it
  const nodesWithCallbacks = useMemo(() =>
    nodes.map((n) =>
      n.type === "idea"
        ? { ...n, data: { ...n.data, onPromote: handlePromoteToTask } }
        : n
    ),
  [nodes, handlePromoteToTask]);

  // ── Guards ────────────────────────────────────────────────────

  if (!activeProjectId) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-tertiary)]">
        Select a project to view its Idea Flow.
      </div>
    );
  }

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center text-xs text-[var(--text-tertiary)]">
        Loading flow…
      </div>
    );
  }

  // ── Render ────────────────────────────────────────────────────

  return (
    <>
    <ContextMenu>
    <ContextMenuTrigger asChild>
    <div
      data-tutorial="flow-canvas"
      className="flex flex-1 min-h-0"
      style={{ background: "var(--background)" }}
      onPointerDownCapture={rememberMenuPoint}
      onContextMenuCapture={rememberMenuPoint}
      onDoubleClick={(e) => {
        // Desktop: double-click on the pane to add an idea node
        if ((e.target as HTMLElement).classList.contains("react-flow__pane")) {
          const flowPos = screenToFlowPosition({ x: e.clientX, y: e.clientY });
          addNode("idea", flowPos.x, flowPos.y);
        }
      }}
    >
      <ReactFlow
        nodes={nodesWithCallbacks}
        edges={edges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        defaultEdgeOptions={DEFAULT_EDGE_OPTIONS}
        onNodesChange={handleNodesChange}
        onEdgesChange={onEdgesChange}
        onConnect={onConnect}
        onNodeDragStart={onNodeDragStart}
        onNodeDragStop={onNodeDragStop}
        onEdgesDelete={onEdgesDelete}
        onNodesDelete={onNodesDelete}
        onNodeDoubleClick={onNodeDoubleClick}
        onNodeClick={isTouchDevice ? (_e, node) => {
          // Mobile: single tap on a node opens edit modal (no double-tap needed)
          if (node.type === "group") return;
          setEditTarget({ nodeId: node.id, type: node.type as IdeaNodeType, data: node.data as Record<string, unknown> });
        } : undefined}
        onNodeContextMenu={onNodeContextMenu}
        onEdgeContextMenu={onEdgeContextMenu}

        connectionLineType={ConnectionLineType.Bezier}
        connectionLineStyle={CONNECTION_LINE_STYLE}
        zoomOnDoubleClick={false}
        zoomOnPinch={true}
        panOnDrag={true}
        minZoom={0.2}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
      >
        <FlowOverlays
          empty={nodes.length === 0}
          addNodeMenu={addNodeMenu}
          onAddNode={(type) => void addNode(type, 120 + Math.random() * 300, 120 + Math.random() * 200)}
          onAutoLayout={handleAutoLayout}
          isTouchDevice={isTouchDevice}
        />
      </ReactFlow>


    </div>
    </ContextMenuTrigger>
    <FlowContextMenu
      menuTarget={menuTarget}
      addNodeMenu={addNodeMenu}
      onAddNodeAtPoint={(type) => {
        const pos = screenToFlowPosition(menuPointRef.current);
        void addNode(type, pos.x, pos.y);
      }}
      onAutoLayout={handleAutoLayout}
      onEditNode={(node) => setEditTarget({ nodeId: node.id, type: node.type as IdeaNodeType, data: node.data as Record<string, unknown> })}
      onDuplicateNode={(node) => void duplicateNode(node)}
      setView={setView}
    />
    </ContextMenu>
    {/* Outside the trigger: React bubbles portal events to React parents, which would send
        right-clicks in the modal's fields to the canvas menu instead of the text-field menu. */}
      {editTarget && (
        <NodeEditModal
          nodeId={editTarget.nodeId}
          type={editTarget.type}
          data={editTarget.data}
          onSave={handleEditSave}
          onClose={() => setEditTarget(null)}
        />
      )}
    </>
  );
}
