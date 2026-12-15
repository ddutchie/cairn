/**
 * People's "Say it as" spellings for desktop voice: reads the People list from
 * the store and loads it the first time it is needed.
 */
import { useCairnStore } from "@/store";
import { sayAsReplacer } from "../../../shared/voice/say-as";

let cached: { people: unknown; say: (text: string) => string } | null = null;

/** Load People if they aren't yet, so the first sentence already knows the spellings. */
export function prepareSayNames(): void {
  const s = useCairnStore.getState();
  if (!s.peopleLoaded) void s.loadPeople();
}

/** The text with every name that has a "Say it as" swapped for that spelling. */
export function sayNames(text: string): string {
  const { people } = useCairnStore.getState();
  if (cached?.people !== people) cached = { people, say: sayAsReplacer(people) };
  return cached.say(text);
}
