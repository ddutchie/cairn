/**
 * The model-only line sent with every spoken prompt (through the prompt's
 * `context`, so the transcript stays clean and nothing in the agent changes).
 */
export const VOICE_PROMPT_CONTEXT =
  "The user is talking to you by voice and hears your reply read aloud. Start with a short spoken answer of two or three " +
  "sentences, with no markdown, lists, tables or code in it. If more detail helps, add it after that answer and say the " +
  "details are in the thread: only the start of a long reply is read aloud. Their message is a speech-to-text " +
  "transcript, so read past small recognition mistakes.";

/** Said when a reply is longer than the voice reads. */
export const REST_IN_THREAD = "The rest is in the thread.";
