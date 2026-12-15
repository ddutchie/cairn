/** People's "Say it as" spellings (set on desktop and synced) for spoken replies. */
import { sayAsReplacer } from "@cairn/shared/voice/say-as";
import { loadPeople } from "@/db/people";

const FRESH_MS = 30_000;
let cached: { at: number; say: (text: string) => string } | null = null;

/** The text with every name that has a "Say it as" swapped for that spelling. */
export function sayNames(text: string): string {
  if (!cached || Date.now() - cached.at > FRESH_MS) {
    let say = (t: string) => t;
    try {
      say = sayAsReplacer(loadPeople());
    } catch {
      // No People database yet: say names as written.
    }
    cached = { at: Date.now(), say };
  }
  return cached.say(text);
}
