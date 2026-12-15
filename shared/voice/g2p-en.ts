/**
 * English words to Kokoro phonemes, dictionary first.
 *
 * Kokoro reads phonemes, not letters. The usual route (kokoro-js / phonemizer)
 * bundles eSpeak NG, which is GPL-3.0 and can't ship inside an MIT app. So
 * Cairn looks words up in Misaki's American English dictionaries (Apache-2.0,
 * the same ones Kokoro was trained with), downloaded on first use. Words the
 * dictionary doesn't know try a few plain suffix rules and are otherwise spelled
 * out letter by letter, which is clumsy but never wrong-sounding gibberish.
 *
 * Input is expected to be speakable text already (see `speakableText`), so
 * numbers are words and markdown is gone.
 */

/** A dictionary entry: one pronunciation, or one per part of speech (heteronyms). */
export type LexiconEntry = string | { DEFAULT?: string; [tag: string]: string | undefined };
export type Lexicon = Record<string, LexiconEntry>;

const VOWEL_START = /^[ˈˌ]?[AIOWYæɑɔəɛɜɪʊʌᵊᵻiu]/;
const PUNCTUATION = new Set([".", ",", "!", "?", ";", ":", "…", "—", "(", ")", "\"", "“", "”"]);
const UNVOICED_FOR_S = /[ptkfθ]$/;
const SIBILANT = /[szʃʒʧʤ]$/;
const UNVOICED_FOR_ED = /[pkfθʃsʧ]$/;

function entryText(entry: LexiconEntry | undefined): string | null {
  if (entry === undefined) return null;
  if (typeof entry === "string") return entry;
  return entry.DEFAULT ?? Object.values(entry).find((v): v is string => typeof v === "string") ?? null;
}

/** Short all-caps words are usually acronyms: say the letters. */
const isAcronym = (word: string) => /^[A-Z]{2,5}$/.test(word);

export class EnglishG2P {
  /**
   * `guess` says a word no dictionary has (most names); without one, such
   * words are spelled out letter by letter.
   */
  constructor(
    private readonly lexicon: Lexicon,
    private readonly guess?: (word: string) => string | null,
  ) {}

  /** Look a word up as written, then lowercase, then capitalised (proper nouns). */
  lookup(word: string): string | null {
    const candidates = [word, word.toLowerCase(), word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()];
    for (const c of candidates) {
      const hit = entryText(this.lexicon[c]);
      if (hit) return hit;
    }
    return null;
  }

  /** Phonemes for one word (letters and apostrophes only). Never returns empty for a non-empty word. */
  word(raw: string): string {
    const word = raw.replace(/[’‘]/g, "'");
    const direct = this.lookup(word);
    if (direct) return direct;

    // Possessive and plural-ish "'s" / "s'".
    const possessive = word.match(/^(.+?)(?:'s|s')$/i);
    if (possessive) {
      const stem = this.lookup(possessive[1]!) ?? this.wordOrSpell(possessive[1]!);
      return withS(stem);
    }

    if (isAcronym(word)) return this.spell(word);

    const stemmed = this.stemmed(word.toLowerCase());
    if (stemmed) return stemmed;
    return this.guessOrSpell(word);
  }

  private wordOrSpell(word: string): string {
    return this.lookup(word) ?? this.stemmed(word.toLowerCase()) ?? this.guessOrSpell(word);
  }

  /** A single letter is its name and an acronym its letters; anything else is guessed where a guesser is given. */
  private guessOrSpell(word: string): string {
    return (word.length > 1 && !isAcronym(word) ? this.guess?.(word) : null) ?? this.spell(word);
  }

  private stemmed(word: string): string | null {
    if (word.length < 4) return null;
    if (word.endsWith("ies")) {
      const stem = this.lookup(`${word.slice(0, -3)}y`);
      if (stem) return withS(stem);
    }
    if (word.endsWith("es")) {
      const stem = this.lookup(word.slice(0, -2));
      if (stem && SIBILANT.test(stem)) return `${stem}ᵻz`;
    }
    if (word.endsWith("s") && !word.endsWith("ss")) {
      const stem = this.lookup(word.slice(0, -1));
      if (stem) return withS(stem);
    }
    if (word.endsWith("ed")) {
      const stem =
        this.lookup(word.slice(0, -2)) ??
        this.lookup(word.slice(0, -1)) ??
        (/(.)\1ed$/.test(word) ? this.lookup(word.slice(0, -3)) : null);
      if (stem) return withEd(stem);
    }
    if (word.endsWith("ing")) {
      const base = word.slice(0, -3);
      const stem =
        this.lookup(base) ?? this.lookup(`${base}e`) ?? (/(.)\1$/.test(base) ? this.lookup(base.slice(0, -1)) : null);
      if (stem) return `${stem}ɪŋ`;
    }
    if (word.endsWith("ly")) {
      const stem = this.lookup(word.slice(0, -2));
      if (stem) return `${stem}li`;
    }
    return null;
  }

  /** Spell a word letter by letter using the dictionary's letter names. */
  spell(word: string): string {
    const letters = [...word.toUpperCase()].filter((c) => /[A-Z]/.test(c));
    return letters.map((c) => this.lookup(c) ?? "").filter(Boolean).join(" ");
  }

  /** Phonemes for a sentence of speakable text. */
  phonemize(text: string): string {
    const tokens = tokenize(text);
    const out: string[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const t = tokens[i]!;
      if (t.kind === "punct") {
        out.push(t.text);
        continue;
      }
      if (t.text.toLowerCase() === "the") {
        const next = tokens[i + 1];
        const nextPh = next?.kind === "word" ? this.word(next.text) : "";
        out.push(VOWEL_START.test(nextPh) ? "ði" : "ðə");
        continue;
      }
      out.push(this.word(t.text));
    }
    return joinTokens(out, tokens);
  }
}

function withS(stem: string): string {
  if (SIBILANT.test(stem)) return `${stem}ᵻz`;
  if (UNVOICED_FOR_S.test(stem)) return `${stem}s`;
  return `${stem}z`;
}

function withEd(stem: string): string {
  if (/[td]$/.test(stem)) return `${stem}ᵻd`;
  if (UNVOICED_FOR_ED.test(stem)) return `${stem}t`;
  return `${stem}d`;
}

interface Token {
  kind: "word" | "punct";
  text: string;
}

/** Words (letters, inner apostrophes) and the punctuation Kokoro knows; hyphens split words. */
export function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  const re = /[A-Za-zÀ-ÖØ-öø-ÿ]+(?:['’][A-Za-z]+)*|[.,!?;:…—()"“”]/g;
  for (const m of text.matchAll(re)) {
    const s = m[0];
    tokens.push({ kind: PUNCTUATION.has(s) ? "punct" : "word", text: s });
  }
  return tokens;
}

function joinTokens(parts: string[], tokens: Token[]): string {
  let out = "";
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i]!;
    if (!part) continue;
    const tok = tokens[i]!;
    const opening = tok.text === "(" || tok.text === "“";
    const attaches = tok.kind === "punct" && !opening;
    const prev = tokens[i - 1];
    const afterOpening = prev && (prev.text === "(" || prev.text === "“");
    if (out && !attaches && !afterOpening) out += " ";
    out += part;
  }
  return out.trim();
}

/** Merge Misaki's gold and silver dictionaries; gold wins. */
export function mergeLexicons(gold: Lexicon, silver: Lexicon): Lexicon {
  return { ...silver, ...gold };
}
