import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { CodebaseMap } from "../../../shared/types/codebase";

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

const codebaseMap = vi.fn(async () => MAP);
const codebaseAnnotate = vi.fn(async () => ({ saved: 1, skipped: [] }));
vi.mock("@/lib/ipc/agent", () => ({ agentClient: { codebaseMap: (...a: unknown[]) => codebaseMap(...(a as [])), codebaseAnnotate: (...a: unknown[]) => codebaseAnnotate(...(a as [])) } }));

import { PartsMap } from "./PartsMap";
import { TooltipProvider } from "@/components/ui/tooltip";

const renderMap = (props: Partial<React.ComponentProps<typeof PartsMap>> = {}) =>
  render(<TooltipProvider><PartsMap cwd="/repo" refreshKey={0} onReindex={() => {}} reindexing={false} {...props} /></TooltipProvider>);

describe("PartsMap", () => {
  beforeEach(() => {
    codebaseMap.mockClear();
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

  it("opens a part's panel with its links and files, and saves an edited description as the user", async () => {
    renderMap();
    fireEvent.click(await screen.findByText("Server"));
    expect(screen.getByText("Used by")).toBeTruthy();
    expect(screen.getByText("zod")).toBeTruthy();
    expect(screen.getByText("log.ts")).toBeTruthy();
    expect(screen.getByText(/out of date: the file changed since/)).toBeTruthy();

    fireEvent.click(screen.getByText("log.ts"));
    expect(openEditorFile).toHaveBeenCalledWith("/repo/server/log.ts");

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
