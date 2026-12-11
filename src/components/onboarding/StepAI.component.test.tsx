/**
 * Onboarding "Connect an AI model" step: Skip when nothing is set, the active
 * provider shown when one is, and the shared "Add an AI provider" dialog.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useCairnStore } from "@/store";
import { StepAI, activeProviderLabel } from "./StepAI";

const initialAi = useCairnStore.getState().aiConfig;

beforeEach(() => {
  useCairnStore.setState({ aiConfig: { ...initialAi, savedProviders: [], activeProviderId: undefined, model: "" } });
});

describe("activeProviderLabel", () => {
  const providers = [{ id: "p1", name: "OpenRouter", model: "default-model" }];

  it("is null with no active provider", () => {
    expect(activeProviderLabel({ savedProviders: providers, activeProviderId: null })).toBeNull();
    expect(activeProviderLabel({ savedProviders: [], activeProviderId: "p1" })).toBeNull();
  });

  it("prefers the surface's model over the provider's default", () => {
    expect(activeProviderLabel({ savedProviders: providers, activeProviderId: "p1", model: "chosen" })).toBe("OpenRouter · chosen");
    expect(activeProviderLabel({ savedProviders: providers, activeProviderId: "p1", model: "" })).toBe("OpenRouter · default-model");
  });
});

describe("StepAI", () => {
  it("offers Skip for now and an Add a provider button when nothing is set", async () => {
    const user = userEvent.setup();
    const onNext = vi.fn();
    render(<StepAI onNext={onNext} />, { wrapper: TooltipProvider });

    expect(screen.getByRole("heading", { name: "Connect an AI model" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Add a provider/ })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Skip for now/ }));
    expect(onNext).toHaveBeenCalledTimes(1);
  });

  it("shows the active provider and Continue once one is set", () => {
    useCairnStore.setState({
      aiConfig: {
        ...initialAi,
        savedProviders: [{ id: "p1", name: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "m1", apiKey: "" }],
        activeProviderId: "p1",
        model: "m1",
      },
    });
    render(<StepAI onNext={vi.fn()} />, { wrapper: TooltipProvider });

    expect(screen.getByText("OpenRouter · m1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Continue/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Skip for now/ })).toBeNull();
  });

  it("opens the shared Add an AI provider dialog for Chat and the coding agent", async () => {
    const user = userEvent.setup();
    render(<StepAI onNext={vi.fn()} />, { wrapper: TooltipProvider });

    await user.click(screen.getByRole("button", { name: /Add a provider/ }));
    expect(await screen.findByText(/Chat and the coding agent need a provider/)).toBeInTheDocument();
  });
});
