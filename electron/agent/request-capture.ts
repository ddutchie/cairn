/**
 * Request capture: with "Save model requests" on (Settings → Agent), every request the loop sends
 * is written as JSON to `<session>/requests/`, exactly as it goes to the provider (system prompt,
 * tool definitions, messages after pruning), with the model, the stream options and the measured
 * breakdown. The API key never reaches the loop, so it can't be in the file; image data is replaced
 * by its size. Only the newest files are kept.
 */
import { mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Api, Context, Model, SimpleStreamOptions } from "@earendil-works/pi-ai";
import { sessionDir } from "./session/log";
import { measureRequest } from "./request-measure";

export const REQUESTS_DIR = "requests";
/** Requests kept per session; older files are deleted as new ones arrive. */
export const KEEP_REQUESTS = 25;

export interface CapturedRequest {
  context: Context;
  model: Model<Api>;
  options: Omit<SimpleStreamOptions, "signal">;
  attempt: number;
}

/** Image data replaced by its length: a capture is for reading, and base64 would dwarf the rest. */
function withoutImageData(context: Context): Context {
  const strip = <T extends { type: string }>(b: T): T => (b.type === "image" && "data" in b ? { ...b, data: `<${String((b as { data: string }).data).length} base64 chars>` } : b);
  return {
    ...context,
    messages: context.messages.map((m) => (m.role === "assistant" || typeof m.content === "string" ? m : { ...m, content: m.content.map(strip) }) as typeof m),
  };
}

export function requestsDir(root: string, sessionId: string): string {
  return path.join(sessionDir(root, sessionId), REQUESTS_DIR);
}

/** Write one request and prune old ones. Resolves to the file path; never throws. */
export async function captureRequest(root: string, sessionId: string, r: CapturedRequest, now: () => number = Date.now): Promise<string | undefined> {
  try {
    const dir = requestsDir(root, sessionId);
    await mkdir(dir, { recursive: true });
    const time = now();
    const { model, options, attempt } = r;
    const body = {
      capturedAt: new Date(time).toISOString(),
      sessionId,
      attempt,
      model: { id: model.id, provider: model.provider, api: model.api, baseUrl: model.baseUrl, contextWindow: model.contextWindow, maxTokens: model.maxTokens },
      options,
      estimatedTokens: measureRequest(r.context),
      chars: {
        systemPrompt: r.context.systemPrompt?.length ?? 0,
        tools: JSON.stringify(r.context.tools ?? []).length,
        messages: JSON.stringify(r.context.messages).length,
      },
      request: withoutImageData(r.context),
    };
    const file = path.join(dir, `${time}-${attempt}.json`);
    await writeFile(file, JSON.stringify(body, null, 2), "utf8");
    const files = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
    await Promise.all(files.slice(0, Math.max(0, files.length - KEEP_REQUESTS)).map((f) => unlink(path.join(dir, f)).catch(() => undefined)));
    return file;
  } catch (err) {
    console.error("[agent] request capture failed:", err);
    return undefined;
  }
}

/** The newest captured request of a session, if any. */
export async function latestRequest(root: string, sessionId: string): Promise<string | undefined> {
  const dir = requestsDir(root, sessionId);
  const files = await readdir(dir).catch(() => [] as string[]);
  const newest = files.filter((f) => f.endsWith(".json")).sort().at(-1);
  return newest ? path.join(dir, newest) : undefined;
}
