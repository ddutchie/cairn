/**
 * Onboarding "Talk to Cairn" step: voice stays off unless switched on, and the
 * models only download when their Download button is pressed.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { VoiceStatus } from "../../../shared/voice/types";

const status: VoiceStatus = {
  packs: [
    { id: "speech", state: "missing", progress: 0, approxMb: 330 },
    { id: "listening", state: "missing", progress: 0, approxMb: 60 },
  ],
  mic: "not-determined",
} as VoiceStatus;

const install = vi.fn(() => Promise.resolve());
vi.mock("@/lib/ipc/voice", () => ({
  voiceClient: {
    isAvailable: () => true,
    status: () => Promise.resolve(status),
    install: (...args: unknown[]) => install(...(args as [])),
    remove: vi.fn(() => Promise.resolve()),
    onDownloadProgress: () => () => {},
  },
}));

import { getVoiceSettings, updateVoiceSettings } from "@/lib/voice/settings";
import { StepVoice } from "./StepVoice";

beforeEach(() => {
  install.mockClear();
  updateVoiceSettings({ enabled: false });
});

async function renderStep(onNext = vi.fn()) {
  render(<StepVoice onNext={onNext} />, { wrapper: TooltipProvider });
  // Let the status request settle.
  await act(async () => {});
  return onNext;
}

describe("StepVoice", () => {
  it("starts off, hides the downloads and offers Skip", async () => {
    const onNext = await renderStep();
    expect(screen.getByRole("switch", { name: "Turn on voice mode" })).toHaveAttribute("aria-checked", "false");
    expect(screen.queryByText("Voice models")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Skip for now/ }));
    expect(onNext).toHaveBeenCalledTimes(1);
    expect(getVoiceSettings().enabled).toBe(false);
  });

  it("turns voice on and lists the models without downloading them", async () => {
    await renderStep();
    fireEvent.click(screen.getByRole("switch", { name: "Turn on voice mode" }));
    expect(getVoiceSettings().enabled).toBe(true);
    expect(screen.getByText("Voice models")).toBeInTheDocument();
    expect(screen.getByText(/About 330 MB/)).toBeInTheDocument();
    expect(screen.getByText(/About 60 MB/)).toBeInTheDocument();
    expect(install).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: /Continue/ })).toBeInTheDocument();
  });

  it("downloads a model only when its Download button is pressed", async () => {
    await renderStep();
    fireEvent.click(screen.getByRole("switch", { name: "Turn on voice mode" }));
    const downloads = screen.getAllByRole("button", { name: /Download/ });
    expect(downloads).toHaveLength(2);
    await act(async () => { fireEvent.click(downloads[1]); });
    expect(install).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith("listening");
  });
});
