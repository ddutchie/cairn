/**
 * Onboarding "Connect your tools" step: lists installed MCP servers and HTTP
 * services with the same on/off switch as Settings → Tools, opens the
 * community installer, and offers Skip until something is on.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useCairnStore } from "@/store";
import type { McpServerConfig, CustomServiceConfig } from "@/types";
import { StepTools } from "./StepTools";

vi.mock("@/components/settings/tools/BrowseCommunityModal", () => ({
  BrowseCommunityModal: ({ onClose }: { onClose: () => void }) => (
    <div role="dialog" aria-label="Browse community">
      <button onClick={onClose}>Close browse</button>
    </div>
  ),
}));

const saveMcpServer = vi.fn(async () => {});
const saveCustomService = vi.fn(async () => {});
const fetchTools = vi.fn(async () => {});

function setup(mcp: Partial<McpServerConfig>[] = [], svc: Partial<CustomServiceConfig>[] = []) {
  useCairnStore.setState({
    activeWorkspaceId: "ws1",
    mcpServers: mcp as McpServerConfig[],
    customServices: svc as CustomServiceConfig[],
    fetchTools,
    saveMcpServer,
    saveCustomService,
  } as never);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("StepTools", () => {
  it("offers to skip when nothing is connected, and loads the workspace's tools", () => {
    setup();
    const onNext = vi.fn();
    render(<StepTools onNext={onNext} />);
    expect(fetchTools).toHaveBeenCalledWith("ws1");
    fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    expect(onNext).toHaveBeenCalled();
  });

  it("opens the community installer and refreshes the list when it closes", () => {
    setup();
    render(<StepTools onNext={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: /Browse connectors/ }));
    expect(screen.getByRole("dialog", { name: "Browse community" })).toBeInTheDocument();
    fetchTools.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "Close browse" }));
    expect(screen.queryByRole("dialog", { name: "Browse community" })).not.toBeInTheDocument();
    expect(fetchTools).toHaveBeenCalledWith("ws1");
  });

  it("turns an installed server or service on with its switch", () => {
    setup(
      [{ id: "m1", name: "Linear", enabled: false, transport: "http" } as Partial<McpServerConfig>],
      [{ id: "s1", name: "Weather", enabled: false }]
    );
    render(<StepTools onNext={vi.fn()} />);
    fireEvent.click(screen.getByRole("switch", { name: "Use Linear" }));
    expect(saveMcpServer).toHaveBeenCalledWith(expect.objectContaining({ id: "m1", enabled: true }));
    fireEvent.click(screen.getByRole("switch", { name: "Use Weather" }));
    expect(saveCustomService).toHaveBeenCalledWith(expect.objectContaining({ id: "s1", enabled: true }));
  });

  it("says Continue once a connection is on", () => {
    setup([{ id: "m1", name: "Linear", enabled: true, transport: "http" } as Partial<McpServerConfig>]);
    render(<StepTools onNext={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
  });
});
