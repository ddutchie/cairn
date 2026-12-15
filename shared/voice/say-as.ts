/**
 * Say people's names the way the user wrote them in "Say it as" on the person's
 * page, by swapping the written name for that spelling just before speech is
 * made. Captions and echo matching keep the original text. Pure.
 */

export interface SayAsPerson {
  name: string;
  sayAs?: string;
}

/**
 * A spelling as a voice reads it: hyphens split syllables ("shi-VAWN" becomes
 * "shi vawn"), and lowercase stops a capitalised syllable being read as an
 * acronym, letter by letter.
 */
function spoken(sayAs: string): string {
  return sayAs.replace(/[-‐–]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A function that swaps every name with a "Say it as" for that spelling. The
 * full name always counts. When the name and the spelling have as many words
 * (spaces only: "shi-vawn kelly" is two), each word also counts on its own, so
 * "Siobhan" alone is said right; a first name two people share with different
 * spellings is left alone. Names match as written (case and whole words), so a
 * person called Will doesn't change "will".
 */
export function sayAsReplacer(people: readonly SayAsPerson[]): (text: string) => string {
  const full = new Map<string, string>();
  const words = new Map<string, string | null>();
  for (const p of people) {
    const name = p.name.trim().replace(/\s+/g, " ");
    const sayAs = p.sayAs?.trim();
    if (!name || !sayAs) continue;
    full.set(name, spoken(sayAs));
    const nameWords = name.split(" ");
    const sayWords = sayAs.split(/\s+/);
    if (nameWords.length < 2 || nameWords.length !== sayWords.length) continue;
    // Every spelling counts towards a clash, also one that keeps the word as written.
    nameWords.forEach((w, i) => {
      const say = spoken(sayWords[i]!);
      const seen = words.get(w);
      words.set(w, seen === undefined || seen === say ? say : null);
    });
  }
  const swaps = new Map(full);
  for (const [w, say] of words) {
    if (say !== null && say !== w.toLowerCase() && !swaps.has(w)) swaps.set(w, say);
  }
  if (swaps.size === 0) return (text) => text;
  // Longest first, so "Siobhan Kelly" wins over "Siobhan".
  const keys = [...swaps.keys()].sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(?<![\\p{L}\\p{N}])(?:${keys.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  return (text) => text.replace(pattern, (m) => swaps.get(m) ?? m);
}
