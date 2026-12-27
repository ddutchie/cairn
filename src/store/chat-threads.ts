/** Showing a chat thread from anywhere: its workspace and project first, then the thread in the rail. */

import { useCairnStore } from "@/store";
import type { ChatThread } from "@/types";

export function openChatThread(thread: ChatThread): void {
  const s = useCairnStore.getState();
  // Set scope + thread atomically: the chat panel's thread-selection effect
  // preserves an explicit selection that is already in scope, so no
  // sequencing (rAF/timeout) is needed and it can't snap to another thread.
  if (thread.workspaceId !== s.activeWorkspaceId) s.setActiveWorkspace(thread.workspaceId);
  s.setActiveProject(thread.projectId ?? null);
  s.setActiveChatThreadId(thread.id);
  s.showRail("chat");
}
