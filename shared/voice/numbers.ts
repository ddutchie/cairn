/**
 * Numbers, money, times and percentages as English words, for the voice.
 *
 * The local voice reads words from a pronunciation dictionary, which has no
 * entries for digits, so every number has to become words before it is
 * spoken. Pure; no platform APIs.
 */

const ONES = [
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
];
const TENS = ["", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
const SCALES: Array<[number, string]> = [
  [1_000_000_000_000, "trillion"],
  [1_000_000_000, "billion"],
  [1_000_000, "million"],
  [1_000, "thousand"],
];

function underHundred(n: number): string {
  if (n < 20) return ONES[n];
  const tens = TENS[Math.floor(n / 10)];
  const rest = n % 10;
  return rest ? `${tens} ${ONES[rest]}` : tens;
}

function underThousand(n: number): string {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  if (!hundreds) return underHundred(rest);
  return rest ? `${ONES[hundreds]} hundred ${underHundred(rest)}` : `${ONES[hundreds]} hundred`;
}

/** A whole number as words ("1204" → "one thousand two hundred four"). Very long numbers are read digit by digit. */
export function integerToWords(digits: string | number): string {
  const text = String(digits).replace(/^\+/, "");
  const negative = text.startsWith("-");
  const clean = negative ? text.slice(1) : text;
  if (!/^\d+$/.test(clean)) return String(digits);
  if (clean.length > 15) return digitsToWords(clean);
  // Up to 15 digits fits exactly in a double.
  let n = Number(clean);
  if (n === 0) return "zero";
  const parts: string[] = [];
  for (const [size, name] of SCALES) {
    if (n >= size) {
      parts.push(`${underThousand(Math.floor(n / size))} ${name}`);
      n %= size;
    }
  }
  if (n > 0) parts.push(underThousand(n));
  return `${negative ? "minus " : ""}${parts.join(" ")}`;
}

/** "407" → "four zero seven". */
export function digitsToWords(digits: string): string {
  return digits.split("").filter((d) => /\d/.test(d)).map((d) => ONES[Number(d)]).join(" ");
}

const ORDINAL_IRREGULAR: Record<string, string> = {
  one: "first", two: "second", three: "third", five: "fifth", eight: "eighth", nine: "ninth", twelve: "twelfth",
};

/** "21" → "twenty first". */
export function ordinalToWords(digits: string): string {
  const words = integerToWords(digits).split(" ");
  const last = words.pop() ?? "";
  let ordinal: string;
  if (ORDINAL_IRREGULAR[last]) ordinal = ORDINAL_IRREGULAR[last];
  else if (last.endsWith("y")) ordinal = `${last.slice(0, -1)}ieth`;
  else ordinal = `${last}th`;
  return [...words, ordinal].join(" ");
}

/** A year the way people say it ("1999" → "nineteen ninety nine", "2026" → "twenty twenty six", "2005" → "two thousand five"). */
export function yearToWords(digits: string): string {
  const n = Number(digits);
  if (!/^\d{4}$/.test(digits)) return integerToWords(digits);
  const hi = Math.floor(n / 100);
  const lo = n % 100;
  if (n >= 2000 && n < 2010) return integerToWords(digits);
  if (lo === 0) return `${underHundred(hi)} hundred`;
  if (lo < 10) return `${underHundred(hi)} oh ${ONES[lo]}`;
  return `${underHundred(hi)} ${underHundred(lo)}`;
}

function decimalToWords(whole: string, fraction: string): string {
  return `${integerToWords(whole || "0")} point ${digitsToWords(fraction)}`;
}

function moneyToWords(symbol: string, amount: string): string {
  const [whole, cents = ""] = amount.replace(/,/g, "").split(".");
  const unit = symbol === "£" ? ["pound", "pounds"] : symbol === "€" ? ["euro", "euros"] : symbol === "¥" ? ["yen", "yen"] : ["dollar", "dollars"];
  const minor = symbol === "£" ? ["penny", "pence"] : ["cent", "cents"];
  const wholeWords = `${integerToWords(whole || "0")} ${whole === "1" ? unit[0] : unit[1]}`;
  const centsValue = Number(cents.padEnd(2, "0").slice(0, 2));
  if (!cents || centsValue === 0 || symbol === "¥") return wholeWords;
  // "$0.99" is ninety nine cents, not "zero dollars and ninety nine cents".
  if (Number(whole || "0") === 0) return `${integerToWords(String(centsValue))} ${centsValue === 1 ? minor[0] : minor[1]}`;
  return `${wholeWords} and ${integerToWords(String(centsValue))} ${centsValue === 1 ? minor[0] : minor[1]}`;
}

function timeToWords(hours: string, minutes: string, suffix = ""): string {
  const h = integerToWords(String(Number(hours)));
  const m = Number(minutes);
  const spokenSuffix = suffix ? ` ${suffix.replace(/\./g, "").toUpperCase().split("").join(" ")}` : "";
  if (m === 0) return suffix ? `${h}${spokenSuffix}` : `${h} o'clock`;
  if (m < 10) return `${h} oh ${ONES[m]}${spokenSuffix}`;
  return `${h} ${underHundred(m)}${spokenSuffix}`;
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];


const MONTH_ABBREVIATIONS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const UNITS: Record<string, [string, string]> = {
  kb: ["kilobyte", "kilobytes"], mb: ["megabyte", "megabytes"], gb: ["gigabyte", "gigabytes"], tb: ["terabyte", "terabytes"],
  km: ["kilometer", "kilometers"], kg: ["kilogram", "kilograms"], ms: ["millisecond", "milliseconds"],
};

/** "March fourteenth" / "March fourteenth, twenty twenty six". */
function dateWords(month: number, day: number, year?: string): string {
  const y = year ? `, ${yearToWords(year.length === 2 ? `20${year}` : year)}` : "";
  return `${MONTHS[month - 1]} ${ordinalToWords(String(day))}${y}`;
}

/** "1/2" → "one half", "3/4" → "three quarters". */
function fractionWords(top: number, bottom: number): string {
  const name = bottom === 2 ? "half" : bottom === 4 ? "quarter" : ordinalToWords(String(bottom));
  const plural = top === 1 ? "" : bottom === 2 ? "s" : "s";
  return `${integerToWords(String(top))} ${top > 1 && bottom === 2 ? "halves" : `${name}${plural}`}`;
}

/** A dotted run of numbers (a version, an IP address): "3.3.7" → "three point three point seven". */
function dottedWords(run: string): string {
  return run.split(".").map((p) => (p.length > 1 && p.startsWith("0") ? digitsToWords(p) : integerToWords(p))).join(" point ");
}

/**
 * Words after "5/16" that make it a quantity, not a date: "5/16 inch", "3/20 of the budget".
 * "in" and a straight quote are left out, so "12/14 in the office" and "12/14" stay dates; the inch mark ″ counts.
 */
const FRACTION_CONTEXT = /^[\s-]*(?:of\b|inch(?:es)?\b|″|cups?\b|teaspoons?\b|tsp\b|tablespoons?\b|tbsp\b|miles?\b|mi\b|pounds?\b|lbs?\b|ounces?\b|oz\b|liters?\b|litres?\b|gallons?\b|feet\b|foot\b|ft\b|yards?\b|meters?\b|metres?\b|kilos?\b|kg\b|grams?\b|g\b|mm\b|cm\b|km\b|hours?\b|minutes?\b|seconds?\b|turns?\b|shares?\b)/i;

/** A slash between numbers: a date, a fraction, or just two numbers. */
function slashWords(a: string, b: string, year?: string, after = ""): string {
  const x = Number(a);
  const y = Number(b);
  if (!year && x >= 1 && x < y && FRACTION_CONTEXT.test(after)) return fractionWords(x, y);
  if (year) {
    if (x > 12 && y >= 1 && y <= 12) return dateWords(y, x, year);
    if (x >= 1 && x <= 12 && y >= 1 && y <= 31) return dateWords(x, y, year);
    return `${integerToWords(a)} slash ${integerToWords(b)} slash ${integerToWords(year)}`;
  }
  if (x >= 1 && x <= 12 && y >= 13 && y <= 31) return dateWords(x, y);
  if (x >= 13 && x <= 31 && y >= 1 && y <= 12 && a.length === 2 && x !== 24) return dateWords(y, x);
  if (x === 24 && y === 7) return "twenty four seven";
  if (x >= 1 && x < y && y <= 10 && y >= 2) return fractionWords(x, y);
  return `${integerToWords(a)} slash ${integerToWords(b)}`;
}

/** A number with optional thousands commas and decimals; a comma after it stays punctuation. */
const NUM = String.raw`(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?`;

/**
 * Replace every number in `text` with words: money, percentages, times,
 * ordinals, years, decimals, ranges and plain integers (with thousands commas).
 */
export function numbersToWords(text: string): string {
  return text
    // A phone number is read digit by digit, in its groups.
    .replace(/(?<![\d-])(?:\+?1[ .-])?\(?(\d{3})\)?[ .-](\d{3})[ .-](\d{4})(?![\d-])/g, (_m, a: string, b: string, c: string) =>
      `${digitsToWords(a)}, ${digitsToWords(b)}, ${digitsToWords(c)}`)
    // Versions and IP addresses: every part is its own number.
    .replace(/\bv(?=\d+(?:\.\d+)+\b)/g, "version ")
    .replace(/(?<![\d.])\d+(?:\.\d+){2,}(?![\d.]\d)/g, (run) => dottedWords(run))
    // A date or fraction written with slashes, not part of a path or a link.
    .replace(/(?<![\w/.-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\w/])/g, (m: string, a: string, b: string, year: string | undefined, offset: number, all: string) =>
      slashWords(a, b, year, all.slice(offset + m.length)))
    // "Dec 14" and "Mar 3, 2026": the month in full, the day as an ordinal.
    .replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.?\s(\d{1,2})(?:,?\s(\d{4}))?(?=[\s,.;:!?)]|$)(?!\s?(?:%|\d|st\b|nd\b|rd\b|th\b))/g,
      (m, mon: string, day: string, year?: string) => (Number(day) >= 1 && Number(day) <= 31 ? dateWords(MONTH_ABBREVIATIONS[mon.toLowerCase()], Number(day), year) : m))
    // An ISO date, before it can be read as a pair of ranges.
    .replace(/(?<![\d-])((?:19|20)\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])(?![\d-])/g, (_m, y: string, mo: string, d: string) =>
      `${MONTHS[Number(mo) - 1]} ${ordinalToWords(String(Number(d)))}, ${yearToWords(y)}`)
    // A minus sign before a number. Not a range like 5-10 or 5 -10, which has a digit before it.
    .replace(/(^|[\s(\[=:,;])(?<!\d\s*)[-−](?=[$£€¥]?\.?\d)/g, "$1minus ")
    .replace(new RegExp(`([$£€¥])(${NUM})(\\s?[kKmMbB]\\b)?`, "g"), (_m, symbol: string, amount: string, scale?: string) => {
      const scaleWord = scale ? { k: " thousand", m: " million", b: " billion" }[scale.trim().toLowerCase()] ?? "" : "";
      if (scaleWord) {
        const unit = symbol === "£" ? "pounds" : symbol === "€" ? "euros" : symbol === "¥" ? "yen" : "dollars";
        const [w, f] = amount.replace(/,/g, "").split(".");
        return `${f ? decimalToWords(w, f) : integerToWords(w)}${scaleWord} ${unit}`;
      }
      return moneyToWords(symbol, amount);
    })
    .replace(/\b(\d{1,2}):([0-5]\d)(?:\s?([ap]\.?m\.?))?(?![\d:])/gi, (_m, h: string, min: string, suffix?: string) => timeToWords(h, min, suffix))
    .replace(/\b(\d{1,2})\s?([ap]\.?m\.?)(?![a-z])/gi, (_m, h: string, suffix: string) => timeToWords(h, "0", suffix))
    .replace(/\b([AP] M)\s?[-–]\s?(?=\w)/g, "$1 to ")
    .replace(new RegExp(`(${NUM})\\s?(KB|MB|GB|TB|km|kg|ms)\\b`, "gi"), (_m, n: string, unit: string) => {
      const [one, many] = UNITS[unit.toLowerCase()];
      return `${numberToken(n)} ${n === "1" ? one : many}`;
    })
    .replace(new RegExp(`(${NUM})k\\b`, "g"), (_m, n: string) => `${numberToken(n)} thousand`)
    .replace(/\b(\d+)x\b/g, (_m, n: string) => `${integerToWords(n)} times`)
    .replace(new RegExp(`(${NUM})\\s?%`, "g"), (_m, n: string) => `${numberToken(n)} percent`)
    .replace(/\b(\d+)(st|nd|rd|th)\b/gi, (_m, n: string) => ordinalToWords(n))
    .replace(/\b(\d+)\s?(?:-|–|to)\s?(\d+)\b/g, (m, a: string, b: string) => (m.includes("to") ? m : `${numberToken(a)} to ${numberToken(b)}`))
    .replace(/\b(1[1-9]\d\d|20\d\d)s\b/g, (_m, y: string) => pluralYear(yearToWords(y)))
    .replace(/(?<![\d.])\b(1[1-9]\d\d|20\d\d)\b(?![\d,.]\d)/g, (_m, y: string) => yearToWords(y))
    // Letters stuck to digits ("Q4", "H2O", "GPT4") are separate words to the voice.
    .replace(/([A-Za-z])(?=\d)/g, "$1 ")
    .replace(/(\d)(?=[A-Za-z])/g, "$1 ")
    .replace(new RegExp(`${NUM}|\\.\\d+`, "g"), (n) => numberToken(n));
}

function pluralYear(words: string): string {
  if (words.endsWith("y")) return `${words.slice(0, -1)}ies`;
  return `${words}s`;
}

function numberToken(raw: string): string {
  const n = raw.replace(/,(?=\d{3}\b)/g, "");
  if (n.includes(".")) {
    const [whole, fraction] = n.split(".");
    return decimalToWords(whole, fraction);
  }
  if (n.length > 1 && n.startsWith("0")) return digitsToWords(n);
  return integerToWords(n);
}
