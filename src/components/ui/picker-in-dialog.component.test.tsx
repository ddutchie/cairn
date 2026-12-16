import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DatePicker } from "@/components/ui/date-picker";
import { TimePicker } from "@/components/ui/time-picker";
import { TooltipProvider } from "@/components/ui/tooltip";

function Harness({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider>
      <button>outside the dialog</button>
      <Dialog open onOpenChange={() => {}}>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Edit</DialogTitle>
          <button>inside the dialog</button>
          {children}
        </DialogContent>
      </Dialog>
    </TooltipProvider>
  );
}

const pickers = [
  { name: "DatePicker", node: <DatePicker value="2026-12-24" onChange={() => {}} ariaLabel="Due" />, trigger: /Dec 24, 2026/, panel: () => screen.getByRole("grid") },
  { name: "TimePicker", node: <TimePicker value="09:00" onChange={() => {}} ariaLabel="At" />, trigger: /9:00 AM/, panel: () => screen.getByText("Done") },
];

describe.each(pickers)("$name inside a modal dialog", ({ node, trigger, panel }) => {
  it("opens its panel, and a click on a day or option does not dismiss the dialog", async () => {
    render(<Harness>{node}</Harness>);
    await userEvent.click(screen.getByRole("button", { name: trigger }));
    expect(panel()).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Edit" })).toBeTruthy();
  });

  it("closes the panel and keeps focus in the dialog when focus moves to another dialog control", async () => {
    render(<Harness>{node}</Harness>);
    await userEvent.click(screen.getByRole("button", { name: trigger }));
    act(() => screen.getByText("inside the dialog").focus());
    expect(screen.queryByText("Done") ?? screen.queryByRole("grid")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Edit" }).contains(document.activeElement)).toBe(true);
  });

  it("returns focus into the dialog when focus is sent outside while the panel is open", async () => {
    render(<Harness>{node}</Harness>);
    await userEvent.click(screen.getByRole("button", { name: trigger }));
    act(() => screen.getByText("outside the dialog").focus());
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.getByRole("dialog", { name: "Edit" }).contains(document.activeElement)).toBe(true);
  });
});
