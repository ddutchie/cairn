import { describe, expect, it } from "vitest";
import { replaceIds, spokenToolLine } from "./ids";
import { SpeechStream, splitSpeakable } from "./sentences";

const names: Record<string, string> = { d0nVS0tQRGex: "Budget", "8SOuMHjjoFkD": "Kitchen renovation" };
const nameFor = (id: string) => names[id];

describe("replaceIds", () => {
  it("drops an id given as an aside to a name", () => {
    expect(replaceIds("I deleted Budget (d0nVS0tQRGex).", nameFor)).toBe("I deleted Budget.");
    expect(replaceIds("Budget (id: `Zz9unknown12`) is gone.", nameFor)).toBe("Budget is gone.");
  });
  it("says the name for a bare or labelled id it knows", () => {
    expect(replaceIds("It's in `8SOuMHjjoFkD` now.", nameFor)).toBe("It's in Kitchen renovation now.");
    expect(replaceIds("The note id: d0nVS0tQRGex is old.", nameFor)).toBe("The Budget is old.");
  });
  it("names a known id that looks like an ordinary word", () => {
    const find = (id: string) => (id === "ABCDEFGHIJKL" ? "Garden plan" : undefined);
    expect(replaceIds("It's in ABCDEFGHIJKL now.", find)).toBe("It's in Garden plan now.");
    expect(spokenToolLine("delete note ABCDEFGHIJKL", { id: "ABCDEFGHIJKL" }, find)).toBe("delete note Garden plan");
  });
  it("leaves ordinary words, unknown tokens and plain asides alone", () => {
    const text = "Renovation (kitchen) uses iPhone15Plus and background tasks.";
    expect(replaceIds(text, nameFor)).toBe(text);
  });
});

describe("spokenToolLine", () => {
  it("leaves out an unknown id argument even when it looks like a word", () => {
    expect(spokenToolLine("delete note ABCDEFGHIJKL", { id: "ABCDEFGHIJKL" }, nameFor)).toBe("delete note");
  });
  it("names known ids and leaves out unknown ones", () => {
    expect(spokenToolLine("delete note d0nVS0tQRGex", { type: "note", id: "d0nVS0tQRGex" }, nameFor)).toBe("delete note Budget");
    expect(spokenToolLine("Read project context for Qq11unknown9", { projectId: "Qq11unknown9" }, nameFor)).toBe("Read project context for");
  });
});

describe("splitSpeakable", () => {
  it("keeps an id label with its id, so an unknown one is still dropped", () => {
    const whole = splitSpeakable("I found the matching note id: Zz9unknown12.", nameFor).join(" ");
    expect(whole).not.toContain("Zz9unknown12");
    const stream = new SpeechStream({ nameForId: nameFor });
    const streamed = [..."I found the matching note id: Zz9unknown12 for you."].flatMap((c) => stream.push(c));
    expect([...streamed, ...stream.flush()].join(" ")).not.toContain("Zz9unknown12");
  });
  it("never reads a known id aloud", () => {
    expect(splitSpeakable("The card lives in 8SOuMHjjoFkD.", nameFor).join(" ")).toBe("The card lives in Kitchen renovation.");
  });
});
