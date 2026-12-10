/**
 * Coming back from the pop-out: a replaced session leaves the new one marked;
 * a pop-in shows the session that was on screen there; a closed window clears
 * the mark once.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const openCodingSession = vi.fn(async (_id: string) => true);
vi.mock("@/store/coding-sessions", () => ({ openCodingSession: (id: string) => openCodingSession(id) }));

import { useCairnStore } from "@/store";
import { handlePoppedIn, handlePoppedOutClosed } from "./session-popout";

const reloadThreadMessages = vi.fn(async () => {});

beforeEach(() => {
  openCodingSession.mockClear();
  reloadThreadMessages.mockClear();
  useCairnStore.setState({ reloadThreadMessages, chatPoppedOut: false, poppedOutSessionId: null, activeChatThreadId: null } as never);
});

describe("handlePoppedIn", () => {
  it("keeps the new pop-out marked when an earlier one was replaced", () => {
    useCairnStore.getState().setChatPoppedOut(true, "chat-b");
    handlePoppedIn({ sessionId: "chat-a", replaced: true });
    expect(useCairnStore.getState().poppedOutSessionId).toBe("chat-b");
    expect(reloadThreadMessages).toHaveBeenCalledWith("a");
  });

  it("clears the mark and shows the session that was on screen", () => {
    useCairnStore.getState().setChatPoppedOut(true, "chat-a");
    handlePoppedIn({ sessionId: "chat-b" });
    expect(useCairnStore.getState().poppedOutSessionId).toBeNull();
    expect(useCairnStore.getState().activeChatThreadId).toBe("b");
    expect(reloadThreadMessages).toHaveBeenCalledWith("a");
    expect(reloadThreadMessages).toHaveBeenCalledWith("b");
  });

  it("opens a coding session picked in the pop-out", () => {
    useCairnStore.getState().setChatPoppedOut(true, "chat-a");
    handlePoppedIn({ sessionId: "sess-1" });
    expect(openCodingSession).toHaveBeenCalledWith("sess-1");
  });
});

describe("handlePoppedOutClosed", () => {
  it("clears the mark and reloads the session", () => {
    useCairnStore.getState().setChatPoppedOut(true, "chat-a");
    handlePoppedOutClosed({ sessionId: "chat-a" });
    expect(useCairnStore.getState().poppedOutSessionId).toBeNull();
    expect(reloadThreadMessages).toHaveBeenCalledWith("a");
  });

  it("does nothing after a pop-in already cleared it", () => {
    handlePoppedOutClosed({ sessionId: null });
    expect(reloadThreadMessages).not.toHaveBeenCalled();
  });
});
