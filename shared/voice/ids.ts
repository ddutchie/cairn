/**
 * Keep internal ids out of what the voice says. A model reply or a tool label can
 * carry a note or task id ("Budget (d0nVS0tQRGex)"); read aloud it is a string of
 * letters. Known ids become the item's name, labelled ids ("id: …") are dropped,
 * and anything else is left alone. Pure.
 */
import { spokenWithoutSecrets } from "../security/secrets";

/** The name of the note, task, project, column or person with this id, if there is one. */
export type NameForId = (id: string) => string | undefined;

const TOKEN = "[A-Za-z0-9_-]{8,40}";
const KINDS = "(?:note|task|card|project|column|person)";

/** Whether an unknown token is clearly an id rather than an ordinary long word, so it can be dropped. */
function looksLikeId(token: string): boolean {
  return /\d|_|[a-z][A-Z]/.test(token);
}

export function replaceIds(text: string, nameFor: NameForId = () => undefined): string {
  // The lookup decides what is an id: some real ones look like words ("ABCDEFGHIJKL").
  const known = (token: string) => nameFor(token)?.trim() || undefined;
  return text
    // "(d0nVS0tQRGex)", "(id: d0nVS0tQRGex)": an aside that only identifies the thing just named.
    .replace(new RegExp(`[ \\t]*[(\\[]\\s*(${KINDS}?[ _]?id\\s*[:=#]?\\s*)?\`?(${TOKEN})\`?\\s*[)\\]]`, "gi"),
      (match, label: string | undefined, token: string) => ((label && looksLikeId(token)) || known(token) ? "" : match))
    // "id: d0nVS0tQRGex" in running text: the name if there is one, else nothing.
    .replace(new RegExp(`\\b(?:with\\s+)?(?:${KINDS}[ _]?)?id\\s*[:=#]\\s*\`?(${TOKEN})\`?`, "gi"),
      (match, token: string) => known(token) ?? (looksLikeId(token) ? "" : match))
    // A bare id the app knows.
    .replace(new RegExp(`(?<![\\w/-])\`?(${TOKEN})\`?(?![\\w-])`, "g"), (match, token: string) => known(token) ?? match);
}

/**
 * A tool label ("Delete note x7Kq…") safe to say: ids passed as arguments are
 * replaced by names, any that can't be named are left out, and secrets are
 * replaced by what they are ("a secret key").
 */
export function spokenToolLine(line: string, args: Record<string, unknown> | undefined, nameFor: NameForId): string {
  let out = line;
  for (const [key, value] of Object.entries(args ?? {})) {
    if (!/^id$|Id$|Ids$/.test(key)) continue;
    for (const id of Array.isArray(value) ? value : [value]) {
      if (typeof id !== "string" || !new RegExp(`^${TOKEN}$`).test(id)) continue;
      // The argument's name says it's an id, so one that can't be named is left out whatever it looks like.
      out = out.split(id).join(nameFor(id)?.trim() ?? "");
    }
  }
  // The line also shows on the iPhone lock screen, so a key or password in an argument never appears.
  return spokenWithoutSecrets(out).replace(/\s+/g, " ").trim();
}
