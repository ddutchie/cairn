import { describe, expect, it } from "vitest";
import { sayAsReplacer } from "./say-as";

describe("sayAsReplacer", () => {
  it("swaps a full name for its spelling, hyphens as syllable breaks", () => {
    const say = sayAsReplacer([{ name: "Siobhan", sayAs: "shi-VAWN" }]);
    expect(say("Ask Siobhan about it.")).toBe("Ask shi vawn about it.");
    expect(say("Siobhan's notes")).toBe("shi vawn's notes");
  });

  it("swaps each word of a longer name when the words line up", () => {
    const say = sayAsReplacer([{ name: "Siobhan Kelly", sayAs: "shi-vawn kelly" }]);
    expect(say("Siobhan Kelly and Siobhan")).toBe("shi vawn kelly and shi vawn");
    expect(say("Kelly")).toBe("Kelly");
  });

  it("only matches the name as written, as a whole word", () => {
    const say = sayAsReplacer([{ name: "Will", sayAs: "vill" }]);
    expect(say("Will said it will rain, Willow.")).toBe("vill said it will rain, Willow.");
  });

  it("leaves a shared first name alone when two people say it differently", () => {
    const say = sayAsReplacer([
      { name: "Andrea Rossi", sayAs: "an-DRAY-a rossi" },
      { name: "Andrea Smith", sayAs: "AN-dree-a smith" },
    ]);
    expect(say("Andrea Rossi met Andrea")).toBe("an dray a rossi met Andrea");
  });

  it("changes nothing without spellings", () => {
    const text = "Siobhan";
    expect(sayAsReplacer([{ name: "Siobhan" }])(text)).toBe(text);
  });
});

describe("sayAsReplacer clashes", () => {
  it("counts a spelling that keeps the name as written", () => {
    const say = sayAsReplacer([
      { name: "Andrea Rossi", sayAs: "andrea rossi" },
      { name: "Andrea Smith", sayAs: "an-dree-a smith" },
    ]);
    expect(say("Andrea")).toBe("Andrea");
  });
});
