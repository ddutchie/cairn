/**
 * Spellcheck actions invoked from the renderer's context menu.
 *
 * The renderer is untrusted: the handler only acts on the misspelling that
 * `attachSpellcheck` last forwarded to that window, so a compromised renderer
 * can't rewrite the user's persistent dictionary.
 */

import { registerContractHandle } from "./registry";
import { handle } from "./result-helpers";
import { lastForwardedMisspelling } from "../spellcheck";

const MAX_WORD_LENGTH = 100;

function assertWord(word: unknown): asserts word is string {
  if (typeof word !== "string" || word.length === 0 || word.length > MAX_WORD_LENGTH) {
    throw new Error("Invalid spellcheck word");
  }
}

export function registerSpellcheckHandlers(): void {
  registerContractHandle("spellcheck:addWord", (e, { word }) =>
    handle(async () => {
      assertWord(word);
      if (lastForwardedMisspelling(e.sender)?.word !== word) throw new Error("Not the current misspelling");
      e.sender.session.addWordToSpellCheckerDictionary(word);
    }),
  );
}
