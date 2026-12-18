import { createContext, useContext } from "react";

/** The originating conversation determines the provider and link behavior. */
export type ConversationSurface = "chat" | "agent";

export const ConversationSurfaceContext = createContext<ConversationSurface>("chat");

export function useConversationSurface(): ConversationSurface {
  return useContext(ConversationSurfaceContext);
}
