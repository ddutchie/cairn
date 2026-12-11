import { describe, expect, it } from "vitest";
import { EnglishG2P, mergeLexicons, tokenize, type Lexicon } from "./g2p-en";
import { chunkPhonemes, styleOffset, styleVector, KOKORO_STYLE_DIM } from "./kokoro";

const lexicon: Lexicon = mergeLexicons(
  {
    the: "ði",
    cat: "kˈæt",
    walk: "wˈɔk",
    note: "nˈOt",
    apple: "ˈæpᵊl",
    hello: "həlˈO",
    read: { DEFAULT: "ɹˈid", VBD: "ɹˈɛd" },
    London: "lˈʌndən",
    box: "bˈɑks",
    A: "ˈA",
    B: "bˈi",
    I: "ˈI",
  },
  { cat: "WRONG", dog: "dˈɔɡ" },
);
const g2p = new EnglishG2P(lexicon);

describe("English G2P", () => {
  it("looks up words with casing fallbacks; gold beats silver", () => {
    expect(g2p.word("Hello")).toBe("həlˈO");
    expect(g2p.word("cat")).toBe("kˈæt");
    expect(g2p.word("dog")).toBe("dˈɔɡ");
    expect(g2p.word("london")).toBe("lˈʌndən");
    expect(g2p.word("read")).toBe("ɹˈid");
  });

  it("adds plain suffixes", () => {
    expect(g2p.word("cats")).toBe("kˈæts");
    expect(g2p.word("notes")).toBe("nˈOts");
    expect(g2p.word("boxes")).toBe("bˈɑksᵻz");
    expect(g2p.word("walked")).toBe("wˈɔkt");
    expect(g2p.word("noted")).toBe("nˈOtᵻd");
    expect(g2p.word("noting")).toBe("nˈOtɪŋ");
    expect(g2p.word("cat's")).toBe("kˈæts");
  });

  it("spells what it doesn't know", () => {
    expect(g2p.word("AB")).toBe("ˈA bˈi");
    expect(g2p.word("bab")).toBe("bˈi ˈA bˈi");
  });

  it("picks the form of 'the' from the next sound", () => {
    expect(g2p.phonemize("The cat.")).toBe("ðə kˈæt.");
    expect(g2p.phonemize("the apple, hello!")).toBe("ði ˈæpᵊl, həlˈO!");
  });

  it("keeps punctuation Kokoro knows and drops the rest", () => {
    expect(tokenize("Hi — there [x]").map((t) => t.text)).toEqual(["Hi", "—", "there", "x"]);
  });
});

describe("Kokoro helpers", () => {
  it("picks the style vector for the input length", () => {
    expect(styleOffset(2)).toBe(0);
    expect(styleOffset(12)).toBe(10 * KOKORO_STYLE_DIM);
    expect(styleOffset(10_000)).toBe(509 * KOKORO_STYLE_DIM);
    const voice = new Float32Array(510 * KOKORO_STYLE_DIM).map((_, i) => i);
    expect(styleVector(voice, 3)[0]).toBe(KOKORO_STYLE_DIM);
  });

  it("chunks long phoneme strings at punctuation", () => {
    const sentence = "ɐ ".repeat(100).trim() + ". ";
    const chunks = chunkPhonemes(sentence.repeat(4), 510);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect([...c].length).toBeLessThanOrEqual(510);
    expect(chunks[0]!.endsWith(".")).toBe(true);
  });
});
