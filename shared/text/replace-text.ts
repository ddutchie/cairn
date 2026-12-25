/**
 * Find-and-replace for the agent's edit tools (`edit` on files, `edit_note` on notes).
 *
 * A model quotes what it read, but not always character for character: line endings are invisible to
 * it, and it types straight quotes and plain hyphens where the text has “curly” ones or a dash. So the
 * text is matched exactly first (whatever its line endings), and only if that finds nothing with those
 * characters treated as equal. What the old and new text have in common at either end is left as it is
 * in the file, so its line endings and quotes survive.
 */

interface Folded {
  text: string;
  /** Where each folded character starts in the source; one more entry marks the end. */
  at: number[];
}

const PLAIN: Record<string, string> = {};
for (const c of "‘’‚‛") PLAIN[c] = "'";
for (const c of "“”„‟") PLAIN[c] = '"';
for (const c of "‐‑‒–—―−") PLAIN[c] = "-";
for (const c of "\u00A0\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200A\u202F\u205F\u3000") PLAIN[c] = " ";

function fold(source: string, punctuation: boolean): Folded {
  let text = "";
  const at: number[] = [];
  for (let i = 0; i < source.length; i++) {
    at.push(i);
    if (source[i] === "\r" && source[i + 1] === "\n") i++;
    text += punctuation ? PLAIN[source[i]] ?? source[i] : source[i];
  }
  at.push(source.length);
  return { text, at };
}

function occurrences(text: string, search: string): number[] {
  const found: number[] = [];
  for (let i = text.indexOf(search); i >= 0; i = text.indexOf(search, i + search.length)) found.push(i);
  return found;
}

/** The line ending most of `text` uses, or undefined when it has none. */
export function lineEnding(text: string): "\n" | "\r\n" | undefined {
  const all = text.split("\n").length - 1;
  if (!all) return undefined;
  return (text.split("\r\n").length - 1) * 2 > all ? "\r\n" : "\n";
}

/** `text` with every line ending the same. */
export function withLineEnding(text: string, ending: "\n" | "\r\n"): string {
  return text.replace(/\r?\n/g, ending);
}

export interface Replacement {
  text: string;
  /** Matches found. More than one without `all` changes nothing: the caller asks for a longer quote. */
  count: number;
}

export function replaceText(source: string, search: string, replacement: string, all = false): Replacement {
  if (!search) return { text: source, count: 0 };
  for (const punctuation of [false, true]) {
    const src = fold(source, punctuation);
    const from = fold(search, punctuation);
    const found = occurrences(src.text, from.text);
    if (!found.length) continue;
    if (found.length > 1 && !all) return { text: source, count: found.length };

    const to = fold(replacement, punctuation);
    const shortest = Math.min(from.text.length, to.text.length);
    let head = 0;
    while (head < shortest && from.text[head] === to.text[head]) head++;
    let tail = 0;
    while (tail < shortest - head && from.text[from.text.length - 1 - tail] === to.text[to.text.length - 1 - tail]) tail++;
    const changed = replacement.slice(to.at[head], to.at[to.text.length - tail]);

    const fileEnding = lineEnding(source);
    let text = "";
    let last = 0;
    for (const i of found) {
      const matched = source.slice(src.at[i], src.at[i + from.text.length]);
      const ending = lineEnding(matched) ?? fileEnding;
      text += source.slice(last, src.at[i + head]) + (ending ? withLineEnding(changed, ending) : changed);
      last = src.at[i + from.text.length - tail];
    }
    return { text: text + source.slice(last), count: found.length };
  }
  return { text: source, count: 0 };
}
