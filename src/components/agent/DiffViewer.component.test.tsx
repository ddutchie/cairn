import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { DiffViewer } from "./DiffViewer";

/** The Diff tab starts on the shown session's own files; "All changes" shows the rest of the tree. */

const patch = (file: string) => `diff --git a/${file} b/${file}
index 1111111..2222222 100644
--- a/${file}
+++ b/${file}
@@ -1 +1 @@
-old
+new
`;
vi.mock("@/lib/ipc/client", () => ({ hasElectron: () => true }));
vi.mock("@/lib/ipc/agent", () => ({ agentClient: { gitDiff: vi.fn(async () => patch("src/mine.ts") + patch("src/theirs.ts")) } }));

function renderDiff(sessionPaths: string[] | null) {
  return render(<TooltipProvider><DiffViewer cwd="/repo" sessionPaths={sessionPaths} /></TooltipProvider>);
}

describe("DiffViewer session scope", () => {
  it("shows the session's files, and all of them on request", async () => {
    renderDiff(["/repo/src/mine.ts"]);
    expect(await screen.findByText("1 file changed (2 in all)")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "All changes" }));
    expect(screen.getByText("2 files changed")).toBeInTheDocument();
  });

  it("shows everything, with no scope switch, when no session is shown", async () => {
    renderDiff(null);
    expect(await screen.findByText("2 files changed")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Diff scope" })).not.toBeInTheDocument();
  });

  it("says when the session has nothing uncommitted", async () => {
    renderDiff([]);
    expect(await screen.findByText("This session has no uncommitted changes")).toBeInTheDocument();
  });
});
