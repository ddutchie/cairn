/**
 * S3Store — a SyncStore in an S3-compatible bucket (AWS S3, Cloudflare R2,
 * Backblaze B2, Supabase Storage, MinIO), over plain `fetch` with AWS
 * Signature Version 4.
 *
 * Why this is safe for the sync protocol: an S3 PUT is all-or-nothing, so
 * readers never see half an oplog; every file still has one writer; and each
 * object's ETag changes with its bytes, so a quiet tick is one list call (see
 * store-transport's caches).
 *
 * Platform-free: the caller supplies `fetch`; hashing uses Web Crypto
 * (`crypto.subtle`), which Node and Electron have. A phone build will need
 * Web Crypto before it can use this store.
 */

import type { StoreEntry, SyncStore } from "./store";
import type { S3ProviderId } from "../types/sync";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
}

export interface S3Location {
  /** The service endpoint, e.g. https://<account>.r2.cloudflarestorage.com. May carry a path (Supabase). */
  endpoint: string;
  /** Signing region ("auto" for R2). */
  region: string;
  bucket: string;
  /** A folder inside the bucket for Cairn's files ("" for the bucket's top level). */
  prefix?: string;
  /** https://endpoint/bucket/key instead of https://bucket.endpoint/key. Every non-AWS service wants this. */
  pathStyle?: boolean;
}

export type S3Config = S3Location & S3Credentials;

/** Single-request upload limit (S3's own is 5 GB; attachments are capped far below). */
const MAX_SIMPLE_UPLOAD = 512 * 1024 * 1024;

/** An S3 error response with its code (NoSuchKey, AccessDenied, SignatureDoesNotMatch, ...). */
export class S3ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    detail: string,
  ) {
    super(`Storage request failed (${status}${code ? ` ${code}` : ""})${detail ? `: ${detail}` : ""}`);
    this.name = "S3ApiError";
  }
}

// ── Signature Version 4 ─────────────────────────────────────────────────────

const encoder = new TextEncoder();

/** The slice of Web Crypto this file uses, typed locally so shared code needs no DOM types. */
interface Subtle {
  digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
  importKey(
    format: "raw",
    keyData: Uint8Array,
    algorithm: { name: "HMAC"; hash: "SHA-256" },
    extractable: boolean,
    usages: "sign"[],
  ): Promise<unknown>;
  sign(algorithm: "HMAC", key: unknown, data: Uint8Array): Promise<ArrayBuffer>;
}

function subtle(): Subtle {
  const c = (globalThis as { crypto?: { subtle?: unknown } }).crypto;
  if (!c?.subtle) throw new Error("This platform has no Web Crypto, which S3 signing needs.");
  return c.subtle as Subtle;
}

function hex(bytes: Uint8Array | ArrayBuffer): string {
  return Array.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A copy backed by its own ArrayBuffer (never a view into a larger or shared one). */
function plain(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out;
}

export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === "string" ? encoder.encode(data) : data;
  return hex(await subtle().digest("SHA-256", plain(bytes)));
}

async function hmac(key: Uint8Array, data: string): Promise<Uint8Array> {
  const k = await subtle().importKey("raw", plain(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle().sign("HMAC", k, encoder.encode(data)));
}

/** RFC 3986 encoding, as SigV4 wants it ("/" kept in paths, encoded in query values). */
export function uriEncode(value: string, keepSlash: boolean): string {
  let out = "";
  for (const byte of encoder.encode(value)) {
    const c = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-._~]/.test(c) || (keepSlash && c === "/")) out += c;
    else out += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

export interface SignInput {
  method: string;
  url: URL;
  /** Headers to sign besides host, x-amz-date and x-amz-content-sha256 (lower-case names). */
  headers?: Record<string, string>;
  payloadHash: string;
  region: string;
  credentials: S3Credentials;
  /** The request time; defaults to now. */
  now?: Date;
}

/**
 * Sign a request; returns the headers to send (without Host, which fetch sets
 * from the URL). The URL's pathname must already be URI-encoded.
 */
export async function signV4(input: SignInput): Promise<Record<string, string>> {
  const now = input.now ?? new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const day = amzDate.slice(0, 8);
  const scope = `${day}/${input.region}/s3/aws4_request`;

  const headers: Record<string, string> = {
    host: input.url.host,
    "x-amz-content-sha256": input.payloadHash,
    "x-amz-date": amzDate,
  };
  for (const [k, v] of Object.entries(input.headers ?? {})) headers[k.toLowerCase()] = v;
  const names = Object.keys(headers).sort();
  const canonicalHeaders = names.map((n) => `${n}:${headers[n].trim().replace(/\s+/g, " ")}\n`).join("");
  const signedHeaders = names.join(";");

  const query = [...input.url.searchParams.entries()]
    .map(([k, v]) => [uriEncode(k, false), uriEncode(v, false)] as const)
    .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const canonical = [input.method, input.url.pathname || "/", query, canonicalHeaders, signedHeaders, input.payloadHash].join("\n");
  const toSign = ["AWS4-HMAC-SHA256", amzDate, scope, await sha256Hex(canonical)].join("\n");

  let key = await hmac(encoder.encode(`AWS4${input.credentials.secretAccessKey}`), day);
  for (const part of [input.region, "s3", "aws4_request"]) key = await hmac(key, part);
  const signature = hex(await hmac(key, toSign));

  const out: Record<string, string> = {};
  for (const n of names) if (n !== "host") out[n] = headers[n];
  out.authorization = `AWS4-HMAC-SHA256 Credential=${input.credentials.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return out;
}

// ── XML (ListObjectsV2 and error bodies) ────────────────────────────────────

function xmlDecode(text: string): string {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, e: string) => {
    if (e[0] === "#") return String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
    return ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e];
  });
}

function xmlTag(xml: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? xmlDecode(m[1]) : null;
}

function xmlBlocks(xml: string, tag: string): string[] {
  return [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "g"))].map((m) => m[1]);
}

export interface ListPage {
  objects: { key: string; etag: string; size: number }[];
  truncated: boolean;
  nextToken: string | null;
}

export function parseListObjects(xml: string): ListPage {
  return {
    objects: xmlBlocks(xml, "Contents").map((c) => ({
      key: xmlTag(c, "Key") ?? "",
      etag: (xmlTag(c, "ETag") ?? "").replace(/^"|"$/g, ""),
      size: Number(xmlTag(c, "Size") ?? 0),
    })),
    truncated: xmlTag(xml, "IsTruncated") === "true",
    nextToken: xmlTag(xml, "NextContinuationToken"),
  };
}

// ── Locations ───────────────────────────────────────────────────────────────

/** Store names are at most `dir/file`; refuse anything that could reach outside the prefix. */
function assertSafeName(name: string): void {
  const parts = name.split("/");
  if (parts.length > 2 || parts.some((p) => !p || p === "." || p === ".." || p.includes("\\") || p.includes("\0"))) {
    throw new Error(`Unsafe sync file name: ${JSON.stringify(name)}`);
  }
}

function normalizePrefix(prefix: string | undefined): string {
  return (prefix ?? "").split("/").filter(Boolean).join("/");
}

/**
 * Check a location before anything is sent to it. Keys are only ever sent to
 * an https endpoint (or a server on this computer, for a local MinIO).
 */
export function validateS3Location(loc: S3Location): string | null {
  let url: URL;
  try {
    url = new URL(loc.endpoint.trim());
  } catch {
    return "The endpoint isn't a web address.";
  }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    return "The endpoint must start with https:// (plain http is only allowed for a server on this computer).";
  }
  if (url.username || url.password || url.search || url.hash) return "The endpoint should be a plain address with no login, ? or #.";
  if (!loc.region.trim()) return "Fill in the region.";
  if (!/^[a-z0-9][a-z0-9.\-_]{1,62}$/i.test(loc.bucket.trim())) return "The bucket name doesn't look right.";
  for (const part of normalizePrefix(loc.prefix).split("/")) {
    if (part === "." || part === ".." || part.includes("\\")) return "The folder can't contain . or .. parts.";
  }
  return null;
}

export class S3Store implements SyncStore {
  readonly kind = "s3" as const;
  readonly cheapReads = false;
  readonly id: string;
  private readonly prefix: string;
  /** Origin plus the encoded path up to (and including) the bucket, no trailing slash. */
  private readonly base: string;

  constructor(
    private readonly config: S3Config,
    private readonly fetchImpl: FetchLike,
    private readonly clock: () => Date = () => new Date(),
  ) {
    const problem = validateS3Location(config);
    if (problem) throw new Error(problem);
    const url = new URL(config.endpoint.trim());
    const endpointPath = url.pathname.replace(/\/+$/, "");
    const bucket = config.bucket.trim();
    this.prefix = normalizePrefix(config.prefix);
    this.base = config.pathStyle
      ? `${url.protocol}//${url.host}${endpointPath}/${uriEncode(bucket, false)}`
      : `${url.protocol}//${bucket}.${url.host}${endpointPath}`;
    this.id = `${url.host}${endpointPath}/${bucket}${this.prefix ? `/${this.prefix}` : ""}`;
  }

  private key(name: string): string {
    assertSafeName(name);
    return this.prefix ? `${this.prefix}/${name}` : name;
  }

  private objectUrl(name: string): URL {
    return new URL(`${this.base}/${uriEncode(this.key(name), true)}`);
  }

  private async send(method: string, url: URL, body?: Uint8Array): Promise<Response> {
    const payloadHash = await sha256Hex(body ?? new Uint8Array());
    const headers = await signV4({
      method,
      url,
      payloadHash,
      region: this.config.region.trim(),
      credentials: this.config,
      now: this.clock(),
    });
    return this.fetchImpl(url.toString(), { method, headers, body: body ? (plain(body) as RequestInit["body"]) : undefined });
  }

  private async fail(res: Response): Promise<never> {
    const text = await res.text().catch(() => "");
    throw new S3ApiError(res.status, xmlTag(text, "Code") ?? "", xmlTag(text, "Message") ?? "");
  }

  async list(dir = ""): Promise<StoreEntry[]> {
    if (dir) assertSafeName(dir);
    const keyPrefix = [this.prefix, dir].filter(Boolean).join("/");
    const listPrefix = keyPrefix ? `${keyPrefix}/` : "";
    const out: StoreEntry[] = [];
    let token: string | null = null;
    do {
      const url = new URL(`${this.base}/`);
      url.searchParams.set("list-type", "2");
      url.searchParams.set("delimiter", "/");
      if (listPrefix) url.searchParams.set("prefix", listPrefix);
      if (token) url.searchParams.set("continuation-token", token);
      const res = await this.send("GET", url);
      if (!res.ok) await this.fail(res);
      const page = parseListObjects(await res.text());
      for (const o of page.objects) {
        if (!o.key.startsWith(listPrefix)) continue;
        const rest = o.key.slice(listPrefix.length);
        if (!rest || rest.includes("/")) continue;
        out.push({ name: dir ? `${dir}/${rest}` : rest, etag: o.etag, size: o.size });
      }
      token = page.truncated ? page.nextToken : null;
    } while (token);
    return out;
  }

  async get(name: string): Promise<Uint8Array | null> {
    const res = await this.send("GET", this.objectUrl(name));
    if (res.status === 404) return null;
    if (!res.ok) await this.fail(res);
    return new Uint8Array(await res.arrayBuffer());
  }

  async put(name: string, bytes: Uint8Array): Promise<void> {
    if (bytes.byteLength > MAX_SIMPLE_UPLOAD) throw new Error(`${name} is too large to sync (over 512 MB).`);
    const res = await this.send("PUT", this.objectUrl(name), bytes);
    if (!res.ok) await this.fail(res);
  }

  /** S3 deletes answer 204 whether or not the object existed, so ask first. */
  async remove(name: string): Promise<boolean> {
    const url = this.objectUrl(name);
    const head = await this.send("HEAD", url);
    if (head.status === 404) return false;
    if (!head.ok) await this.fail(head);
    const res = await this.send("DELETE", url);
    if (!res.ok && res.status !== 404) await this.fail(res);
    return true;
  }

  async removeDir(dir: string): Promise<void> {
    for (const entry of await this.list(dir)) {
      const res = await this.send("DELETE", this.objectUrl(entry.name));
      if (!res.ok && res.status !== 404) await this.fail(res);
    }
  }
}

// ── Presets ─────────────────────────────────────────────────────────────────

export type S3Provider = S3ProviderId;

export interface S3ProviderPreset {
  id: S3Provider;
  label: string;
  /** What the user types in the first field, if not a full endpoint. */
  accountHint: string | null;
  defaultRegion: string;
  pathStyle: boolean;
}

export const S3_PROVIDERS: S3ProviderPreset[] = [
  { id: "r2", label: "Cloudflare R2", accountHint: "Account ID", defaultRegion: "auto", pathStyle: true },
  { id: "b2", label: "Backblaze B2", accountHint: null, defaultRegion: "us-west-004", pathStyle: true },
  { id: "supabase", label: "Supabase Storage", accountHint: "Project ref", defaultRegion: "us-east-1", pathStyle: true },
  { id: "aws", label: "Amazon S3", accountHint: null, defaultRegion: "us-east-1", pathStyle: false },
  { id: "minio", label: "MinIO", accountHint: null, defaultRegion: "us-east-1", pathStyle: true },
  { id: "other", label: "Other S3-compatible", accountHint: null, defaultRegion: "us-east-1", pathStyle: true },
];

/** The endpoint a preset implies, or null when the user has to type one (MinIO, other). */
export function presetEndpoint(provider: S3Provider, region: string, account: string): string | null {
  const r = region.trim();
  const a = account.trim();
  switch (provider) {
    case "r2":
      return a ? `https://${a}.r2.cloudflarestorage.com` : null;
    case "b2":
      return r ? `https://s3.${r}.backblazeb2.com` : null;
    case "supabase":
      return a ? `https://${a}.supabase.co/storage/v1/s3` : null;
    case "aws":
      return r ? `https://s3.${r}.amazonaws.com` : null;
    default:
      return null;
  }
}
