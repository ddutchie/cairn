import { describe, expect, it } from "vitest";
import { integerToWords, numbersToWords, yearToWords } from "./numbers";
import { VOICE_PROMPT_CONTEXT } from "./context";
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

  it("speaks a number that starts a sentence mid-line, and still drops list markers", () => {
    expect(splitSpeakable("How many came? 12. That's a lot.")).toEqual(["How many came?", "twelve.", "That's a lot."]);
    expect(splitSpeakable("Two steps:\n1. Open the note.\n2. Tap share.")).toEqual(["Two steps:", "Open the note.", "Tap share."]);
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

describe("numbers the voice used to mangle", () => {
  const say = numbersToWords;
  it("reads slash dates and fractions", () => {
    expect(say("due 12/14")).toBe("due December fourteenth");
    expect(say("on 12/14/2026")).toBe("on December fourteenth, twenty twenty six");
    expect(say("on 14/12/2026")).toBe("on December fourteenth, twenty twenty six");
    expect(say("3/4 of it")).toBe("three quarters of it");
    expect(say("1/2 cup")).toBe("one half cup");
    expect(say("24/7 support")).toBe("twenty four seven support");
    expect(say("5/16 inch")).toBe("five sixteenths inch");
    expect(say("3/20 of the budget")).toBe("three twentieths of the budget");
    expect(say("Meet on 12/14 in the office.")).toBe("Meet on December fourteenth in the office.");
    expect(say('Meet on "12/14".')).toBe('Meet on "December fourteenth".');
    expect(say("Use a 5/16″ drill bit.")).toBe("Use a five sixteenths″ drill bit.");
    expect(say("Dec 14.")).toBe("December fourteenth.");
    expect(say("on Mar 3, 2026 we")).toBe("on March third, twenty twenty six we");
  });
  it("reads versions and addresses part by part", () => {
    expect(say("v3.3.7")).toBe("version three point three point seven");
    expect(say("10.0.0.1")).toBe("ten point zero point zero point one");
    expect(say("3.14")).toBe("three point one four");
  });
  it("reads a phone number digit by digit and not as a range", () => {
    expect(say("call 555-123-4567")).toBe("call five five five, one two three, four five six seven");
  });
  it("keeps letters and digits apart, and says common units", () => {
    expect(say("Q4")).toBe("Q four");
    expect(say("H2O")).toBe("H two O");
    expect(say("10GB and 5km")).toBe("ten gigabytes and five kilometers");
    expect(say("1.5k users, 3x faster")).toBe("one point five thousand users, three times faster");
    expect(say("9am-5pm")).toBe("nine A M to five P M");
  });
  it("reads small money and yen", () => {
    expect(say("$0.99")).toBe("ninety nine cents");
    expect(say("¥500")).toBe("five hundred yen");
    expect(say("¥5k")).toBe("five thousand yen");
  });
});

describe("what the voice leaves out of a reply", () => {
  it("drops emoji and says an email address as one", () => {
    expect(speakableText("Done 🎉 mail me at a.b@c.com")).toBe("Done mail me at an email address.");
    expect(speakableText("Nice 👍🏽 work 🇺🇸 pick 1️⃣ and 👨‍👩‍👧 now")).toBe("Nice work pick and now.");
  });
  it("does not add a full stop after a closing quote", () => {
    expect(speakableText('He said "stop."')).toBe('He said "stop."');
  });
});

describe("hands-free voice replies", () => {
  it("keeps a comma where the first clause is cut, instead of adding a full stop", () => {
    expect(speakableText("Work backwards from Friday,")).toBe("Work backwards from Friday,");
  });
  it("doesn't take a numbered list marker for the end of a sentence", () => {
    const stream = new SpeechStream();
    const out = [...stream.push("Steps:\n1. Check your Node version.\n2. Run the command.\n"), ...stream.flush()];
    expect(out.join(" ")).not.toMatch(/(^|\s)(one|two)\.(\s|$)/);
  });
  it("asks the model for the whole answer in spoken words, not a pointer to the thread", () => {
    expect(VOICE_PROMPT_CONTEXT).toMatch(/never send them to the thread/);
    expect(VOICE_PROMPT_CONTEXT).not.toMatch(/details are in the thread/);
  });
});
