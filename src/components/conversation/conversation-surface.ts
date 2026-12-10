import { createContext, useContext } from "react";

/**
 * Which surface a conversation is rendered in. Shared conversation components
 * (tool cards, links) read it to decide where a click goes: from the Agent view
 * it opens beside the session (editor, Diff tab); from chat it navigates.
 */
export type ConversationSurface = "chat" | "agent";

export const ConversationSurfaceContext = createContext<ConversationSurface>("chat");

export function useConversationSurface(): ConversationSurface {
  return useContext(ConversationSurfaceContext);
}
