import { nameToEmoji } from "gemoji";

/** `:smile:` → 😄, using GitHub's names. Unknown codes stay as typed. */
export function replaceEmojiCodes(text: string): string {
  if (!text.includes(":")) return text;
  return text.replace(/:([a-z0-9_+-]+):/g, (code, name: string) =>
    Object.prototype.hasOwnProperty.call(nameToEmoji, name) ? nameToEmoji[name] : code,
  );
}
