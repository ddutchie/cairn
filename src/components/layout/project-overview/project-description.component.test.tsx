import { describe, it, expect, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProjectDescription } from "./project-description";

// jsdom does no layout: fake the clamp by reporting content taller than the box.
function fakeLayout(scrollHeight: number, clientHeight: number) {
  Object.defineProperty(HTMLElement.prototype, "scrollHeight", { configurable: true, get: () => scrollHeight });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => clientHeight });
}
afterEach(() => {
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).scrollHeight;
  delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
});

describe("ProjectDescription", () => {
  it("shows no control when the text fits", () => {
    fakeLayout(60, 60);
    render(<ProjectDescription text="Short." />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("clamps a long description and toggles it open and closed", async () => {
    fakeLayout(300, 72);
    const user = userEvent.setup();
    render(<ProjectDescription text={"A very long description. ".repeat(50)} />);
    const para = document.querySelector("p")!;
    expect(para.className).toContain("line-clamp-3");

    const more = screen.getByRole("button", { name: "Show more" });
    expect(more).toHaveAttribute("aria-expanded", "false");
    await user.click(more);
    expect(para.className).not.toContain("line-clamp-3");
    const less = screen.getByRole("button", { name: "Show less" });
    expect(less).toHaveAttribute("aria-expanded", "true");
    await user.click(less);
    expect(para.className).toContain("line-clamp-3");
  });
});
