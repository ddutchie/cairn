import { describe, expect, it } from "vitest";
import {
  citedNotes, extractFacts, factsDropped, isPlainWikilink, noteLinkTargets, sameMembers, titlesMentioned, unresolvedWikilinks, wikilinkTargets, wordCount,
} from "./graders";

describe("persona graders", () => {
  it("reads wikilink targets, with aliases, headings and embeds", () => {
    expect(wikilinkTargets("See [[Vaswani 2017]], [[Ho 2020|diffusion]] and [[Lit review#Gaps]] plus ![[fig1.png]]."))
      .toEqual(["Vaswani 2017", "Ho 2020", "Lit review", "fig1.png"]);
  });

  it("flags citations that point at notes that don't exist (P2: nothing invented)", () => {
    const titles = ["Vaswani 2017", "Ho 2020"];
    expect(unresolvedWikilinks("Both agree ([[vaswani 2017]], [[Ho 2020|Ho]]).", titles)).toEqual([]);
    expect(unresolvedWikilinks("Smith disagrees [[Smith 2019]] [[Smith 2019]].", titles)).toEqual(["Smith 2019"]);
  });

  it("reads the note-id links chat writes as citations, with their headings", () => {
    const text = "Self-attention won [Vaswani 2017 \u203a Results](cairn://note/n-vas#Results \"source\"). "
      + "See [Lit review \u203a Open %28gaps%29](cairn://note/n%2Dlit#Open%20%28gaps%29) and [Dao 2022](cairn://note/n-dao).";
    expect(noteLinkTargets(text)).toEqual([
      { noteId: "n-vas", heading: "Results" },
      { noteId: "n-lit", heading: "Open (gaps)" },
      { noteId: "n-dao" },
    ]);
    expect(noteLinkTargets("[site](https://example.com) and [[Vaswani 2017]]")).toEqual([]);
  });

  it("grades citations in either form, by id for links so a renamed note still counts (P2)", () => {
    const notes = [{ id: "n-vas", title: "Vaswani 2017 (renamed)" }, { id: "n-dao", title: "Dao 2022" }];
    const text = "Dao keeps full attention [[Dao 2022]]; so did [Vaswani 2017](cairn://note/n-vas \"source\"). "
      + "Again [Dao](cairn://note/n-dao). Smith disagrees [[Smith 2019]] [made up](cairn://note/n-ghost).";
    expect(citedNotes(text, notes)).toEqual({ cited: ["Dao 2022", "Vaswani 2017 (renamed)"], unresolved: ["Smith 2019", "n-ghost"] });
    expect(citedNotes("No sources here.", notes)).toEqual({ cited: [], unresolved: [] });
  });

  it("finds which real card titles an answer names (M1, S4, L4)", () => {
    expect(titlesMentioned("Start with **Fix login redirect**, then add dark mode toggle.", ["Fix login redirect", "Add dark mode toggle", "Write launch post"]))
      .toEqual(["Fix login redirect", "Add dark mode toggle"]);
  });

  it("counts words the way a reader would (P4: under 150 words)", () => {
    expect(wordCount("## Summary\n\n- Three **papers** agree, see [[Ho 2020|Ho]].\n- One [disagrees](http://x).")).toBe(8);
    expect(wordCount("")).toBe(0);
  });

  it("extracts the facts a rewrite must keep (L3: Rephrase and Change Tone change no facts)", () => {
    const facts = extractFacts("The Acme Health newsletter grew 42% to 1,200 readers on 2026-11-03, Jordan Lee said \"ship it\".");
    expect(facts).toEqual(expect.arrayContaining(["42%", "1,200", "2026-11-03", "Acme Health", "Jordan Lee", "ship it"]));
    expect(facts).not.toContain("The Acme Health");
  });

  it("reports dropped facts and tolerates thousands separators", () => {
    const src = "Acme Health grew 42% to 1,200 readers.";
    expect(factsDropped(src, "Readers at acme health rose 42%, reaching 1200.")).toEqual([]);
    expect(factsDropped(src, "Acme Health grew a lot to about a thousand readers.")).toEqual(["42%", "1,200"]);
  });

  it("accepts an ISO date spelled out, but not a different day (L3: Change Tone writes dates out)", () => {
    const src = "Send it by 2026-12-14, then invoice on 2026-12-01.";
    expect(factsDropped(src, "Please send it by December 14, then invoice on Dec. 1st.")).toEqual([]);
    expect(factsDropped(src, "Send it by 14 December 2026 and invoice on the 1st of December.")).toEqual([]);
    expect(factsDropped(src, "Send it by December 15, then invoice on December 1.")).toEqual(["2026-12-14"]);
    expect(factsDropped(src, "Send it by November 14, then invoice on December 10.")).toEqual(["2026-12-14", "2026-12-01"]);
  });

  it("reads accented names, and doesn't join names across a line break", () => {
    expect(extractFacts("We met Élise Dupont at Acme Health.")).toEqual(expect.arrayContaining(["Élise Dupont", "Acme Health"]));
    const sig = "Thanks,\nLeo Park\nPark Writing";
    expect(extractFacts(sig)).toEqual(expect.arrayContaining(["Leo Park", "Park Writing"]));
    expect(factsDropped(sig, "Thanks, Leo Park, Park Writing")).toEqual([]);
  });

  it("doesn't treat a greeting as part of a name", () => {
    expect(extractFacts("Hi Jordan, the Acme Health issue is out.")).not.toContain("Hi Jordan");
    expect(factsDropped("Hi Jordan, the Acme Health issue is out.", "Dear Jordan, the Acme Health issue has shipped.")).toEqual([]);
  });

  it("accepts only plain Obsidian wikilinks (P3)", () => {
    expect(isPlainWikilink("[[Ho 2020]]")).toBe(true);
    expect(isPlainWikilink("[[Ho 2020|Ho]]")).toBe(true);
    expect(isPlainWikilink("[[Ho 2020#Method]]")).toBe(true);
    expect(isPlainWikilink("[Ho 2020](cairn://note/n_123)")).toBe(false);
    expect(isPlainWikilink("[[n_123|Ho|2020]]")).toBe(false);
  });

  it("compares two id lists card for card (S4)", () => {
    expect(sameMembers(["a", "b"], ["b", "a"])).toEqual({ missing: [], extra: [] });
    expect(sameMembers(["a", "c"], ["a", "b"])).toEqual({ missing: ["b"], extra: ["c"] });
  });
});
