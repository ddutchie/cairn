import { describe, expect, it } from "vitest";
import { EnglishG2P } from "./g2p-en";
import { arpabetToMisaki, readNpy } from "./g2p-guess";

describe("ARPAbet to Misaki", () => {
  it("writes words the way Misaki's dictionary does", () => {
    expect(arpabetToMisaki(["K", "AE1", "T"])).toBe("kˈæt");
    expect(arpabetToMisaki(["B", "AY1", "T"])).toBe("bˈIt");
    expect(arpabetToMisaki(["AH0", "B", "AW1", "T"])).toBe("əbˈWt");
    expect(arpabetToMisaki(["B", "ER1", "D"])).toBe("bˈɜɹd");
    expect(arpabetToMisaki(["S", "OW1", "F", "AH0"])).toBe("sˈOfə");
  });

  it("flaps a t between a vowel and an unstressed one, as American English does", () => {
    expect(arpabetToMisaki(["W", "AO1", "T", "ER0"])).toBe("wˈɔɾəɹ");
    expect(arpabetToMisaki(["AH0", "T", "AE1", "K"])).toBe("ətˈæk");
  });
});

describe("readNpy", () => {
  it("reads a little-endian float32 array and its shape", () => {
    const header = "{'descr': '<f4', 'fortran_order': False, 'shape': (2, 2), }";
    const padded = header.padEnd(118, " ") + "\n";
    const bytes = new Uint8Array(10 + padded.length + 16);
    bytes.set([0x93, ..."NUMPY"].map((c) => (typeof c === "string" ? c.charCodeAt(0) : c)), 0);
    bytes[6] = 1;
    new DataView(bytes.buffer).setUint16(8, padded.length, true);
    bytes.set(new TextEncoder().encode(padded), 10);
    const view = new DataView(bytes.buffer);
    [1, 2, 3, 4].forEach((x, i) => view.setFloat32(10 + padded.length + i * 4, x, true));
    expect(readNpy(bytes)).toEqual({ shape: [2, 2], data: Float32Array.of(1, 2, 3, 4) });
  });
});

describe("EnglishG2P with a guesser", () => {
  const lexicon = { cat: "kˈæt", A: "ˈA", B: "bˈi", C: "sˈi" };

  it("guesses unknown words instead of spelling them", () => {
    const g2p = new EnglishG2P(lexicon, (w) => (w === "Thabo" ? "θˈAbO" : null));
    expect(g2p.word("Thabo")).toBe("θˈAbO");
    expect(g2p.word("cat")).toBe("kˈæt");
  });

  it("still spells short all-caps words and single letters", () => {
    const g2p = new EnglishG2P(lexicon, () => "wrong");
    expect(g2p.word("ABC")).toBe("ˈA bˈi sˈi");
    expect(g2p.word("ABC's")).not.toContain("wrong");
    expect(g2p.word("B")).toBe("bˈi");
  });

  it("spells unknown words without a guesser, as before", () => {
    expect(new EnglishG2P(lexicon).word("Cab")).toBe("sˈi ˈA bˈi");
  });
});
