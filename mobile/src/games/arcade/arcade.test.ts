import { describe, expect, it } from "vitest";
import { NO_HUD } from "@cairn/shared/arcade/pixel/hud";
import { ArcadeMenu } from "@cairn/shared/arcade/menu";

describe("arcade menu", () => {
  it("paginates cartridges inside the playfield, clear of the rail", () => {
    const m = new ArcadeMenu({ width: 240, height: 320, hud: { ...NO_HUD, top: 5, right: 30 }, bests: { wayfinder: 12 } });
    expect(m.pageCount).toBe(3);
    expect(m.cards.map((c) => c.id)).toEqual(["office", "task-force", "wayfinder", "inbox-zero"]);
    for (const c of m.cards) {
      expect(c.x + c.w).toBeLessThanOrEqual(240 - 30);
      expect(c.y + c.h).toBeLessThanOrEqual(320);
    }
    expect(m.cards[2].best).toBe(12);
    expect(m.titleY).toBeGreaterThan(5);

    m.setPage(1);
    expect(m.cards.map((c) => c.id)).toEqual(["stacker", "breakout", "basecamp", "tideglass"]);

    m.setPage(2);
    expect(m.cards.map((c) => c.id)).toEqual(["powder-run", "angler", "little-fire", "astro-miner"]);

    // Page-3 layout stability: titleY and pageY do not jump when the last page has fewer cards.
    const mPage1 = new ArcadeMenu({ width: 240, height: 320, hud: { ...NO_HUD, top: 5, right: 30 } });
    expect(m.titleY).toBe(mPage1.titleY);
    expect(m.pageY).toBe(mPage1.pageY);

    // Asymmetric bottom inset: last card and footer stay clear of hud.bottom = 60.
    const mBot = new ArcadeMenu({ width: 220, height: 320, hud: { ...NO_HUD, bottom: 60 } });
    const last = mBot.cards[mBot.cards.length - 1];
    expect(last.y + last.h).toBeLessThanOrEqual(320 - 60);
    expect(mBot.pageY).toBeLessThanOrEqual(320 - 60);
  });

  it("uses a 2-column grid on wide viewports and adapts on resize", () => {
    const m = new ArcadeMenu({ width: 480, height: 320, inputMode: "pointer" });
    expect(m.cols).toBe(2);
    expect(m.perPage).toBe(8);
    expect(m.pageCount).toBe(2);
    expect(m.cards).toHaveLength(8);
    // Two columns side by side
    expect(m.cards[1].y).toBe(m.cards[0].y);
    expect(m.cards[1].x).toBeGreaterThan(m.cards[0].x);

    // Keyboard navigation across grid columns and pages
    expect(m.setKey("ArrowRight", true)).toBe(true);
    expect(m.selected).toBe(1);
    expect(m.setKey("ArrowDown", true)).toBe(true);
    expect(m.selected).toBe(3);

    // Shrink back to narrow folded width
    m.resize(220, 320);
    expect(m.cols).toBe(1);
    expect(m.pageCount).toBe(3);
    expect(m.cards).toHaveLength(4);
  });

  it("opens the tapped game after its blink, and only once", () => {
    const m = new ArcadeMenu({ width: 180, height: 320 });
    m.setPage(1);
    const c = m.cards[0];
    m.down(0, 0);
    expect(m.chosen).toBeNull();
    m.down(c.x + 5, c.y + 5);
    m.down(m.cards[1].x + 5, m.cards[1].y + 5);
    expect(m.chosen).toBe(0);
    for (let i = 0; i < 30; i++) m.step();
    expect(m.events).toEqual(["page", "select", "open:stacker"]);
  });
});
