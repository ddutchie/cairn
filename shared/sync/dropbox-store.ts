/**
 * DropboxStore — a SyncStore in the user's Dropbox app folder (Apps/<app>/),
 * over the Dropbox HTTP API with plain `fetch`.
 *
 * Why this is safe for the sync protocol: an upload only becomes visible once
 * Dropbox has the whole file, so readers never see half an oplog; every file
 * still has one writer; and each file's `rev` is a ready-made etag, so a quiet
 * tick is one list call (see store-transport's caches).
 *
 * Platform-free: the caller supplies `fetch` and a token source.
 */

import type { StoreEntry, SyncStore } from "./store";
import { DROPBOX_API, DropboxAuthRevokedError, type FetchLike } from "./dropbox-oauth";

const DROPBOX_CONTENT = "https://content.dropboxapi.com/2";
/** Dropbox's single-request upload limit. Attachments are capped well below it. */
const MAX_SIMPLE_UPLOAD = 150 * 1024 * 1024;

export interface DropboxTokenProvider {
  /** A valid access token; `force` refreshes it (after a 401). */
  token(force?: boolean): Promise<string>;
}

/** A Dropbox API error with its machine-readable summary (e.g. "path/not_found/.."). */
export class DropboxApiError extends Error {
  constructor(
    readonly status: number,
    readonly summary: string,
  ) {
    super(`Dropbox request failed (${status}): ${summary || "no details"}`);
    this.name = "DropboxApiError";
  }
  get notFound(): boolean {
    return this.status === 409 && /(^|\/)not_found(\/|$)/.test(this.summary);
  }
}

/** A Dropbox failure in plain words, for the sync status line. */
export function explainDropboxError(err: unknown): string {
  if (err instanceof DropboxAuthRevokedError || (err as { revoked?: boolean })?.revoked) {
    return "Dropbox sign-in has expired. Sign in to Dropbox again in Settings, Sync.";
  }
  if (err instanceof DropboxApiError) {
    if (/insufficient_space/.test(err.summary)) return "Your Dropbox is full, so Cairn can't save changes there.";
    if (err.status === 429) return "Dropbox asked Cairn to slow down. It will try again shortly.";
    if (err.status === 401) return "Dropbox didn't accept the sign-in. Sign in to Dropbox again in Settings, Sync.";
    if (err.status >= 500) return "Dropbox is having trouble right now. Cairn will try again shortly.";
  }
  const message = err instanceof Error ? err.message : String(err);
  return /fetch failed|network request failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(message)
    ? "Couldn't reach Dropbox. Check your connection."
    : message;
}

/**
 * Dropbox-API-Arg is an HTTP header, so it must be ASCII: escape everything
 * else as \uXXXX, which JSON readers decode back.
 */
export function dropboxApiArg(value: unknown): string {
  return JSON.stringify(value).replace(/[\u007f-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

/** Store names are at most `dir/file`; refuse anything that could reach outside the app folder. */
function assertSafeName(name: string): void {
  const parts = name.split("/");
  if (parts.length > 2 || parts.some((p) => !p || p === "." || p === ".." || p.includes("\\") || p.includes("\0"))) {
    throw new Error(`Unsafe sync file name: ${JSON.stringify(name)}`);
  }
}

function dropboxPath(name: string): string {
  assertSafeName(name);
  return `/${name}`;
}

interface ListEntry {
  ".tag": "file" | "folder" | "deleted";
  name: string;
  rev?: string;
  size?: number;
}

interface ListPage {
  entries: ListEntry[];
  cursor: string;
  has_more: boolean;
}

export class DropboxStore implements SyncStore {
  readonly kind = "dropbox" as const;
  readonly cheapReads = false;
  readonly id: string;

  constructor(
    accountId: string,
    private readonly auth: DropboxTokenProvider,
    private readonly fetchImpl: FetchLike,
  ) {
    this.id = accountId;
  }

  /** One API call, retried once with a fresh token if Dropbox says the token expired. */
  private async call(url: string, init: (token: string) => RequestInit): Promise<Response> {
    let res = await this.fetchImpl(url, init(await this.auth.token()));
    if (res.status === 401) {
      res = await this.fetchImpl(url, init(await this.auth.token(true)));
    }
    if (!res.ok) {
      let summary = "";
      try {
        const text = await res.text();
        try {
          summary = (JSON.parse(text) as { error_summary?: string }).error_summary ?? text;
        } catch {
          summary = text;
        }
      } catch {
        /* no body */
      }
      throw new DropboxApiError(res.status, summary.slice(0, 300));
    }
    return res;
  }

  private rpc(endpoint: string, body: unknown): Promise<Response> {
    return this.call(`${DROPBOX_API}/${endpoint}`, (token) => ({
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }));
  }

  async list(dir = ""): Promise<StoreEntry[]> {
    const path = dir ? dropboxPath(dir) : "";
    const out: StoreEntry[] = [];
    let page: ListPage;
    try {
      page = (await (await this.rpc("files/list_folder", { path, recursive: false, limit: 2000 })).json()) as ListPage;
    } catch (err) {
      if (err instanceof DropboxApiError && err.notFound) return [];
      throw err;
    }
    for (;;) {
      for (const e of page.entries) {
        if (e[".tag"] === "deleted") continue;
        const name = dir ? `${dir}/${e.name}` : e.name;
        out.push(e[".tag"] === "file" ? { name, etag: e.rev ?? "", size: e.size } : { name, etag: "" });
      }
      if (!page.has_more) break;
      page = (await (await this.rpc("files/list_folder/continue", { cursor: page.cursor })).json()) as ListPage;
    }
    return out;
  }

  async get(name: string): Promise<Uint8Array | null> {
    const path = dropboxPath(name);
    try {
      const res = await this.call(`${DROPBOX_CONTENT}/files/download`, (token) => ({
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Dropbox-API-Arg": dropboxApiArg({ path }) },
      }));
      return new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (err instanceof DropboxApiError && err.notFound) return null;
      throw err;
    }
  }

  async put(name: string, bytes: Uint8Array): Promise<void> {
    const path = dropboxPath(name);
    if (bytes.byteLength > MAX_SIMPLE_UPLOAD) {
      throw new Error(`${name} is too large to sync through Dropbox (${bytes.byteLength} bytes).`);
    }
    await this.call(`${DROPBOX_CONTENT}/files/upload`, (token) => ({
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/octet-stream",
        // mute: no "file changed" notification on the user's other devices for every tick.
        "Dropbox-API-Arg": dropboxApiArg({ path, mode: "overwrite", autorename: false, mute: true }),
      },
      body: bytes as unknown as RequestInit["body"],
    }));
  }

  async remove(name: string): Promise<boolean> {
    try {
      await this.rpc("files/delete_v2", { path: dropboxPath(name) });
      return true;
    } catch (err) {
      if (err instanceof DropboxApiError && err.notFound) return false;
      throw err;
    }
  }

  async removeDir(dir: string): Promise<void> {
    await this.remove(dir);
  }
}
