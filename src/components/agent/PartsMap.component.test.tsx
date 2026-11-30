import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CodebaseFocus, CodebaseMap } from "../../../shared/types/codebase";

const openEditorFile = vi.fn();
vi.mock("@/store", () => ({ useCairnStore: { getState: () => ({ openEditorFile }) } }));
vi.mock("@/lib/viz/hooks", () => ({ useFontScale: () => 1 }));

const MAP: CodebaseMap = {
  folder: "/repo",
  builtAt: "2026-11-30T00:00:00.000Z",
  hasGit: true,
  churnDays: 180,
  parts: [
    { id: "server", label: "server", layer: 0, files: 2, lines: 300, hotspot: 0.9, externals: ["zod"], annotation: { name: "Server", summary: "Logging and the API.", source: "agent", updatedAt: "x", stale: false }, described: 1, stale: 1 },
    { id: "web", label: "web", layer: 1, files: 1, lines: 50, hotspot: 0, externals: [], annotation: null, described: 0, stale: 0 },
  ],
  edges: [{ source: "web", target: "server", weight: 3, mutual: false }],
  files: [
    { path: "server/log.ts", partId: "server", lines: 200, symbols: 4, fanIn: 2, fanOut: 0, churn: 12, lastChanged: null, hotspot: 0.9, annotation: { name: null, summary: "Writes log lines.", source: "user", updatedAt: "x", stale: true } },
    { path: "server/api.ts", partId: "server", lines: 100, symbols: 2, fanIn: 0, fanOut: 1, churn: 0, lastChanged: null, hotspot: 0, annotation: null },
    { path: "web/app.ts", partId: "web", lines: 50, symbols: 1, fanIn: 0, fanOut: 1, churn: 0, lastChanged: null, hotspot: 0, annotation: null },
  ],
  findings: [
    { id: "hotspot:server/log.ts", kind: "hotspot", severity: "warn", title: "server/log.ts", detail: "Changed in 12 commits.", files: ["server/log.ts"] },
    { id: "orphans", kind: "orphan", severity: "info", title: "1 file nothing imports", detail: "Maybe dead.", files: ["server/api.ts"] },
  ],
  coverage: { parts: 2, partsDescribed: 1, files: 3, filesDescribed: 1, filesStale: 1 },
};

const FOCUS: CodebaseFocus = {
  folder: "/repo",
  partId: "server",
  path: null,
  title: "Server",
  summary: "Logging and the API.",
  crumbs: [{ label: "Server", path: null }],
  nodes: [
    { id: "n:server/api.ts", kind: "file", path: "server/api.ts", label: "api.ts", name: null, summary: null, stale: false, files: 1, lines: 100, hotspot: 0, changedRecently: false, layer: 1 },
    { id: "n:server/log", kind: "group", path: "server/log", label: "log", name: null, summary: null, stale: true, files: 3, lines: 200, hotspot: 0.9, changedRecently: true, layer: 0 },
  ],
  usedBy: [{ id: "p:web", kind: "part", label: "web", partId: "web" }],
  uses: [{ id: "x:zod", kind: "package", label: "zod" }],
  edges: [
    { source: "p:web", target: "n:server/log", weight: 2 },
    { source: "n:server/api.ts", target: "n:server/log", weight: 1 },
    { source: "n:server/log", target: "x:zod", weight: 1 },
  ],
  hiddenFiles: 0,
};

const codebaseMap = vi.fn(async () => MAP);
const codebaseFocus = vi.fn(async (_folder: string, _part: string, path?: string | null) => (
  path ? { ...FOCUS, path, title: "Server / log", crumbs: [...FOCUS.crumbs, { label: "log", path }], nodes: [] } : FOCUS
));
const codebaseAnnotate = vi.fn(async () => ({ saved: 1, skipped: [] }));
vi.mock("@/lib/ipc/agent", () => ({
  agentClient: {
    codebaseMap: (...a: unknown[]) => codebaseMap(...(a as [])),
    codebaseFocus: (...a: unknown[]) => codebaseFocus(...(a as [string, string, string | null])),
    codebaseAnnotate: (...a: unknown[]) => codebaseAnnotate(...(a as [])),
  },
}));

import { PartsMap } from "./PartsMap";
import { TooltipProvider } from "@/components/ui/tooltip";

const renderMap = (props: Partial<React.ComponentProps<typeof PartsMap>> = {}) =>
  render(<TooltipProvider><PartsMap cwd="/repo" refreshKey={0} onReindex={() => {}} reindexing={false} {...props} /></TooltipProvider>);

describe("PartsMap", () => {
  beforeEach(() => {
    codebaseMap.mockClear();
    codebaseFocus.mockClear();
    codebaseAnnotate.mockClear();
    openEditorFile.mockClear();
  });

  it("shows parts with their descriptions, and health when nothing is selected", async () => {
    renderMap();
    expect(await screen.findByText("Server")).toBeTruthy();
    expect(screen.getByText("Logging and the API.")).toBeTruthy();
    expect(screen.getByText("No description yet")).toBeTruthy();
    expect(screen.getByText("1 out of date")).toBeTruthy();
    expect(screen.getByText("Hotspots")).toBeTruthy();
    expect(screen.getByText("Nothing imports these")).toBeTruthy();
    expect(screen.getByText(/1 of 2 parts and 1 of 3 files, 1 out of date/)).toBeTruthy();
  });

  it("opens a part's focus view and panel, drills into a folder and goes back", async () => {
    renderMap();
    fireEvent.click(await screen.findByText("Server"));
    expect(await screen.findByText("Inside Server")).toBeTruthy();
    expect(codebaseFocus).toHaveBeenCalledWith("/repo", "server", null);
    // Column heading in the focus view, and the panel's section.
    expect(screen.getAllByText("Used by").length).toBe(2);
    expect(screen.getByText("Changed this week")).toBeTruthy();
    expect(screen.getByText("Out of date")).toBeTruthy();

    // A file card opens the file; a folder card drills in.
    fireEvent.click(screen.getAllByText("api.ts")[0]);
    expect(openEditorFile).toHaveBeenCalledWith("/repo/server/api.ts");
    fireEvent.click(screen.getByText("log"));
    await waitFor(() => expect(codebaseFocus).toHaveBeenCalledWith("/repo", "server", "server/log"));
    expect(await screen.findByText("Inside Server / log")).toBeTruthy();

    // The breadcrumb steps back up, then out to all parts.
    fireEvent.click(screen.getAllByRole("button", { name: "Server" })[0]);
    expect(await screen.findByText("Inside Server")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "All parts" }));
    expect(screen.queryByText("Inside Server")).toBeNull();
    expect(screen.getByText("Hotspots")).toBeTruthy();
  });

  it("shows a part's files in the panel and saves an edited description as the user", async () => {
    renderMap();
    fireEvent.click(await screen.findByText("Server"));
    expect(screen.getByText("log.ts")).toBeTruthy();
    expect(screen.getByText(/out of date: the file changed since/)).toBeTruthy();

    fireEvent.click(screen.getByText("log.ts"));
    expect(openEditorFile).toHaveBeenCalledWith("/repo/server/log.ts");

    // A failed save keeps the editor open with the text.
    codebaseAnnotate.mockRejectedValueOnce(new Error("disk full"));
    fireEvent.click(screen.getAllByRole("button", { name: "Edit description" })[0]);
    fireEvent.change(screen.getByPlaceholderText("One sentence: what it does and why it exists"), { target: { value: "Draft." } });
    fireEvent.click(screen.getByText("Save"));
    expect(await screen.findByText("disk full")).toBeTruthy();
    expect((screen.getByPlaceholderText("One sentence: what it does and why it exists") as HTMLTextAreaElement).value).toBe("Draft.");
    // So does a save the main process skipped.
    codebaseAnnotate.mockResolvedValueOnce({ saved: 0, skipped: [{ target: "server", reason: "no part with that id" }] } as never);
    fireEvent.click(screen.getByText("Save"));
    expect(await screen.findByText("Not saved: no part with that id.")).toBeTruthy();
    expect((screen.getByPlaceholderText("One sentence: what it does and why it exists") as HTMLTextAreaElement).value).toBe("Draft.");
    fireEvent.click(screen.getByText("Cancel"));

    fireEvent.click(screen.getAllByRole("button", { name: "Edit description" })[0]);
    const box = screen.getByPlaceholderText("One sentence: what it does and why it exists");
    fireEvent.change(box, { target: { value: "Everything the server does." } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() => expect(codebaseAnnotate).toHaveBeenCalledWith("/repo", [{ part: "server", name: "Server", summary: "Everything the server does." }]));
    await waitFor(() => expect(codebaseMap).toHaveBeenCalledTimes(2));
  });

  it("asks for a reindex when the index predates the map", async () => {
    codebaseMap.mockResolvedValueOnce({ ...MAP, files: MAP.files.map((f) => ({ ...f, lines: 0 })) });
    const onReindex = vi.fn();
    renderMap({ onReindex });
    fireEvent.click(await screen.findByRole("button", { name: /Reindex/ }));
    expect(onReindex).toHaveBeenCalled();
  });
});
