/**
 * Onboarding "Let chat search your notes": off by default with the download
 * size shown, and one switch turns search on for the open workspace.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";

const turnOn = vi.fn(async (_ws: string | null, _m: string, onPhase: (p: { kind: string }) => void) => { onPhase({ kind: "indexing" }); });
const turnOff = vi.fn(async () => {});
let saved = { enabled: false, modelId: "Xenova/bge-small-en-v1.5" };

vi.mock("@/lib/local-search", () => ({
  DEFAULT_SEARCH_MODEL_ID: "Xenova/bge-small-en-v1.5",
  readLocalSearch: () => Promise.resolve(saved),
  localSearchModel: () => Promise.resolve({ id: "Xenova/bge-small-en-v1.5", sizeBytes: 34_014_426 }),
  turnOnLocalSearch: (...a: Parameters<typeof turnOn>) => turnOn(...a),
  turnOffLocalSearch: () => turnOff(),
}));

import { LocalSearchCard } from "./LocalSearchCard";

beforeEach(() => {
  turnOn.mockClear();
  turnOff.mockClear();
  saved = { enabled: false, modelId: "Xenova/bge-small-en-v1.5" };
  useCairnStore.setState({ activeWorkspaceId: "ws-1" });
});

async function renderCard(onChange = vi.fn()) {
  render(<LocalSearchCard onChange={onChange} />, { wrapper: TooltipProvider });
  await act(async () => {});
  return onChange;
}

describe("LocalSearchCard", () => {
  it("starts off and says how big the download is", async () => {
    await renderCard();
    expect(screen.getByRole("switch", { name: "Let chat search your notes" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/Downloads a 32 MB model once/)).toBeInTheDocument();
    expect(turnOn).not.toHaveBeenCalled();
  });

  it("turns search on for the open workspace and shows progress", async () => {
    const onChange = await renderCard();
    await act(async () => { fireEvent.click(screen.getByRole("switch", { name: "Let chat search your notes" })); });
    expect(turnOn).toHaveBeenCalledWith("ws-1", "Xenova/bge-small-en-v1.5", expect.any(Function));
    expect(onChange).toHaveBeenCalledWith(true);
    expect(screen.getByRole("status")).toHaveTextContent("Indexing your notes");
  });

  it("shows search already on, and turns it off", async () => {
    saved = { enabled: true, modelId: "Xenova/bge-small-en-v1.5" };
    const onChange = await renderCard();
    const sw = screen.getByRole("switch", { name: "Let chat search your notes" });
    expect(sw).toHaveAttribute("aria-checked", "true");
    await act(async () => { fireEvent.click(sw); });
    expect(turnOff).toHaveBeenCalled();
    expect(onChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("status")).toBeNull();
  });
});
