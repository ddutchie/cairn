/**
 * The model-only line sent with every spoken prompt (through the prompt's
 * `context`, so the transcript stays clean and nothing in the agent changes).
 */
export const VOICE_PROMPT_CONTEXT =
  "The user is talking to you by voice, hands-free, and can't look at a screen. Everything you write is read aloud to them, " +
  "in full, so give the whole answer: never send them to the thread or a screen for the rest. Speak naturally, in short " +
  "sentences, with no markdown, headings, bullet points, numbered lists, tables or code. Say steps in order in words " +
  "(\"first\u2026, then\u2026\"), read a comparison out as sentences, and describe commands and code by what they do, " +
  "spelling a short command out, unless they ask you to write code. Keep it as short as the question allows, and lead " +
  "with the answer. This is only about what you say: notes, tasks, files and code you write with tools keep their normal " +
  "format and full content, exactly as if they had typed the request. Their message is a speech-to-text transcript, so read past small recognition mistakes.";

/** Said when a reply is longer than the voice reads. */
export const REST_IN_THREAD = "The rest is in the thread.";
