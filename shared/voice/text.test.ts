import { describe, expect, it } from "vitest";
import { integerToWords, numbersToWords, yearToWords } from "./numbers";
import { speakableText, SPOKEN_CODE_NOTE, SPOKEN_TABLE_NOTE } from "./speakable";
import { SentenceSplitter, SpeechStream, splitSpeakable } from "./sentences";
import { StatusLineThrottle } from "./status-lines";

describe("numbers to words", () => {
  it("reads integers, years, money, times and percentages", () => {
    expect(integerToWords(0)).toBe("zero");
    expect(integerToWords(2042)).toBe("two thousand forty two");
    expect(yearToWords("1999")).toBe("nineteen ninety nine");
    expect(numbersToWords("It costs $12.50.")).toContain("twelve dollars");
    expect(numbersToWords("Meet at 3:30 pm")).toContain("three thirty");
    expect(numbersToWords("Up 15%")).toContain("fifteen percent");
  });
});

describe("speakable text", () => {
  it("drops markdown but keeps the words", () => {
    expect(speakableText("## **Big** news")).toBe("Big news.");
    expect(speakableText("See [the plan](https://x.y) now")).toBe("See the plan now.");
    expect(speakableText("Run `npm test` first")).toBe("Run npm test first.");
  });

  it("replaces code and tables with a pointer to the thread", () => {
    expect(speakableText("```ts\nconst a = 1;\n```")).toBe(SPOKEN_CODE_NOTE);
    expect(speakableText("| a | b |\n|---|---|\n| 1 | 2 |")).toBe(SPOKEN_TABLE_NOTE);
  });

  it("says bare links as a link", () => {
    expect(speakableText("Open https://example.com today")).toBe("Open a link today.");
  });
});

describe("sentence splitting", () => {
  it("cuts the first piece early at a clause so speech starts fast", () => {
    const s = new SentenceSplitter();
    const out = s.push("Sure, I moved the three notes into the archive folder, and then I tidied the tags. ");
    expect(out[0]).toBe("Sure, I moved the three notes into the archive folder,");
  });

  it("does not end sentences at abbreviations or decimals", () => {
    const pieces = splitSpeakable("Version 3.5 is out, e.g. for Mac. It works.");
    expect(pieces.join(" | ")).not.toContain("e. |");
    expect(pieces.some((p) => p.includes("three point five"))).toBe(true);
  });

  it("streams deltas and says the code note once per reply", () => {
    const stream = new SpeechStream();
    const said = [
      ...stream.push("Here it is.\n```js\na()\n```\nAnd again:\n```js\nb()\n```\n"),
      ...stream.flush(),
    ];
    expect(said.filter((s) => s.includes(SPOKEN_CODE_NOTE))).toHaveLength(1);
    expect(said[0]).toBe("Here it is.");
  });
});

describe("status line throttle", () => {
  it("speaks at most one line per interval and never repeats", () => {
    const t = new StatusLineThrottle(4000);
    expect(t.offer("Searching your notes", 0)).toBe("Searching your notes.");
    expect(t.offer("Reading a note", 1000)).toBeNull();
    expect(t.offer("Searching your notes", 5000)).toBeNull();
    expect(t.offer("Reading a note", 5000)).toBe("Reading a note.");
  });
});

describe("review fixes for speakable text", () => {
  it("keeps negatives and punctuation after numbers", async () => {
    const { numbersToWords } = await import("./numbers");
    expect(numbersToWords("The temperature is -5 degrees.")).toBe("The temperature is minus five degrees.");
    expect(numbersToWords("There are 2, not 3.")).toBe("There are two, not three.");
    expect(numbersToWords("5-10 days")).toBe("five to ten days");
    expect(numbersToWords("5 -10 days")).toBe("five to ten days");
    expect(numbersToWords("It moved -.5 points.")).toBe("It moved minus zero point five points.");
    expect(numbersToWords("1,234")).toBe("one thousand two hundred thirty four");
  });

  it("doesn't read indented code, display math or tables without outer pipes", async () => {
    const { splitSpeakable } = await import("./sentences");
    const { SPOKEN_CODE_NOTE, SPOKEN_TABLE_NOTE } = await import("./speakable");
    expect(splitSpeakable("  ```js\nconst n = 1;\n  ```\nDone.\n").join(" ")).toBe(`${SPOKEN_CODE_NOTE} Done.`);
    expect(splitSpeakable("$$\nx = 1\n$$\nDone.\n").join(" ")).toBe("Done.");
    expect(splitSpeakable("Name | Value\n--- | ---\nalpha | 1\n\nDone.\n").join(" ")).toBe(`${SPOKEN_TABLE_NOTE} Done.`);
    expect(splitSpeakable("Pick a or b | c.\nDone.\n").join(" ")).toContain("Done.");
  });

  it("doesn't read a table row that arrives split across deltas", async () => {
    const { SpeechStream } = await import("./sentences");
    const { SPOKEN_TABLE_NOTE } = await import("./speakable");
    const stream = new SpeechStream();
    const out = [
      ...stream.push("Here it is.\n\nName | Value\n--- | ---\nalpha"),
      ...stream.push(" | 1\n\nThat's all."),
      ...stream.flush(),
    ];
    expect(out.join(" ")).not.toMatch(/alpha/);
    expect(out).toContain(SPOKEN_TABLE_NOTE);
    expect(out.join(" ")).toMatch(/That's all/);
  });
});
