import { beforeEach, describe, expect, it, vi } from "vitest";
import { createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { TaskCard } from "@/types";

/** Images in a task: pasted or dropped on the description, and named on the collapsed card. */

const uploadAsset = vi.fn();
vi.mock("@/lib/ipc/notes", () => ({ noteFilesClient: { uploadAsset: (...args: unknown[]) => uploadAsset(...args) } }));
vi.mock("./card-detail-sidebar", () => ({ CardDetailSidebar: () => null }));
vi.mock("@/components/agent/SpawnAgentModal", () => ({ SpawnAgentModal: () => null }));
vi.mock("@/components/notes/NoteMarkdownPreview", () => ({
  NoteMarkdownPreview: ({ content }: { content: string }) => <div>{content}</div>,
}));

let state: Record<string, unknown>;
vi.mock("@/store", () => ({
  useCairnStore: Object.assign(
    (selector: (s: Record<string, unknown>) => unknown) => selector(state),
    { getState: () => state },
  ),
}));

import { CardDetailBody } from "./card-detail-body";
import { CardDescriptionPreview } from "./card-description-preview";

const updateCard = vi.fn();

function setCard(description: string) {
  const card = {
    id: "card-1", columnId: "todo", projectId: "p1", workspaceId: "ws", title: "T", description,
    tagIds: [], linkedNoteIds: [], blockedByIds: [],
  } as unknown as TaskCard;
  state = {
    cards: [card], columns: [], projects: [], notes: [], tags: [], activeWorkspaceId: null,
    updateCard, getProjectNotes: () => [], getWorkspaceProjects: () => [], setView: vi.fn(),
  };
}

const image = (name = "shot.png") => {
  const file = new File(["x"], name, { type: "image/png" });
  Object.defineProperty(file, "arrayBuffer", { value: async () => new ArrayBuffer(1) });
  return file;
};

beforeEach(() => {
  vi.clearAllMocks();
  uploadAsset.mockImplementation(async (name: string) => ({ assetUrl: `![[${name}]]` }));
  setCard("before");
});

describe("CardDetailBody — images", () => {
  const edit = () => {
    render(<CardDetailBody cardId="card-1" />);
    fireEvent.click(screen.getByText("before"));
    return screen.getByPlaceholderText(/Add a description/) as HTMLTextAreaElement;
  };

  it("embeds a pasted image at the cursor, saved with the description", async () => {
    const textarea = edit();
    textarea.setSelectionRange(0, 0);
    fireEvent.paste(textarea, { clipboardData: { types: ["Files"], files: [image()] } });
    await waitFor(() => expect(textarea.value).toBe("![[shot.png]]before"));
    fireEvent.blur(textarea);
    expect(updateCard).toHaveBeenCalledExactlyOnceWith("card-1", { description: "![[shot.png]]before" });
  });

  it("appends a dropped image when the description is not being edited", async () => {
    render(<CardDetailBody cardId="card-1" />);
    fireEvent.drop(screen.getByText("before"), { dataTransfer: { types: ["Files"], files: [image()] } });
    await waitFor(() => expect(updateCard).toHaveBeenCalledWith("card-1", { description: "before\n\n![[shot.png]]" }));
  });

  it("keeps an image whose upload ends after the editor closed", async () => {
    let finish!: (r: { assetUrl: string }) => void;
    uploadAsset.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const textarea = edit();
    fireEvent.paste(textarea, { clipboardData: { types: ["Files"], files: [image()] } });
    await waitFor(() => expect(uploadAsset).toHaveBeenCalled());
    fireEvent.blur(textarea);
    finish({ assetUrl: "![[shot.png]]" });
    await waitFor(() => expect(updateCard).toHaveBeenLastCalledWith("card-1", { description: "before\n\n![[shot.png]]" }));
  });

  it("adds the image to an editor opened during the upload", async () => {
    let finish!: (r: { assetUrl: string }) => void;
    uploadAsset.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    render(<CardDetailBody cardId="card-1" />);
    fireEvent.drop(screen.getByText("before"), { dataTransfer: { types: ["Files"], files: [image()] } });
    await waitFor(() => expect(uploadAsset).toHaveBeenCalled());
    fireEvent.click(screen.getByText("before"));
    const textarea = screen.getByPlaceholderText(/Add a description/) as HTMLTextAreaElement;
    textarea.setSelectionRange(6, 6);
    finish({ assetUrl: "![[shot.png]]" });
    await waitFor(() => expect(textarea.value).toBe("before![[shot.png]]"));
    expect(updateCard).not.toHaveBeenCalled();
  });

  it("keeps text selected during the upload", async () => {
    const textarea = edit();
    textarea.setSelectionRange(0, 0);
    fireEvent.paste(textarea, { clipboardData: { types: ["Files"], files: [image()] } });
    textarea.setSelectionRange(0, 6);
    await waitFor(() => expect(textarea.value).toBe("before![[shot.png]]"));
  });

  it("leaves a paste that holds text to the browser", () => {
    const textarea = edit();
    const paste = createEvent.paste(textarea, { clipboardData: { types: ["text/plain", "Files"], files: [image()] } });
    fireEvent(textarea, paste);
    expect(paste.defaultPrevented).toBe(false);
    expect(uploadAsset).not.toHaveBeenCalled();
  });

  it("stops when the workspace changes while the file is read", async () => {
    render(<CardDetailBody cardId="card-1" />);
    const file = new File(["x"], "shot.png", { type: "image/png" });
    Object.defineProperty(file, "arrayBuffer", {
      value: async () => { state.activeWorkspaceId = "other"; return new ArrayBuffer(1); },
    });
    fireEvent.drop(screen.getByText("before"), { dataTransfer: { types: ["Files"], files: [file] } });
    expect((await screen.findByRole("alert")).textContent).toMatch(/workspace changed/);
    expect(uploadAsset).not.toHaveBeenCalled();
    expect(updateCard).not.toHaveBeenCalled();
  });

  it("says why an image was refused", async () => {
    uploadAsset.mockRejectedValue(new Error("file too large"));
    render(<CardDetailBody cardId="card-1" />);
    fireEvent.drop(screen.getByText("before"), { dataTransfer: { types: ["Files"], files: [image()] } });
    expect((await screen.findByRole("alert")).textContent).toBe("Couldn't add shot.png: file too large");
    expect(updateCard).not.toHaveBeenCalled();
  });
});

describe("CardDescriptionPreview — images", () => {
  it("names an embedded image instead of reporting a missing note", () => {
    const { container } = render(<CardDescriptionPreview content="see ![[shot.png|300]] and [[Nope]]" />);
    expect(container.textContent).toBe("see shot.png and [[Nope]]");
    expect(screen.queryByTitle("Note not found: shot.png")).toBeNull();
  });

  it("leaves a PDF embed to the note lookup", () => {
    render(<CardDescriptionPreview content="![[Report.pdf]]" />);
    expect(screen.getByTitle("Note not found: Report.pdf")).toBeTruthy();
  });
});
