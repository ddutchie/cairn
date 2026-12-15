/**
 * People's "Say it as" spellings for desktop voice: reads the People list from
 * the store and loads it the first time it is needed.
 */
import { useCairnStore } from "@/store";
import { sayAsReplacer } from "../../../shared/voice/say-as";

/** How long the first sentence waits for People before it is said with names as written. */
const LOAD_WAIT_MS = 1000;

let cached: { people: unknown; say: (text: string) => string } | null = null;
let loading: Promise<void> | null = null;

/** Resolves once People are loaded (or after a short wait), so the first sentence already knows the spellings. */
export function sayNamesReady(): Promise<void> {
  const s = useCairnStore.getState();
  if (s.peopleLoaded) return Promise.resolve();
  loading ??= s.loadPeople().finally(() => {
    loading = null;
  });
  return Promise.race([loading, new Promise<void>((resolve) => setTimeout(resolve, LOAD_WAIT_MS))]);
}

/** The text with every name that has a "Say it as" swapped for that spelling. */
export function sayNames(text: string): string {
  const { people } = useCairnStore.getState();
  if (cached?.people !== people) cached = { people, say: sayAsReplacer(people) };
  return cached.say(text);
}
