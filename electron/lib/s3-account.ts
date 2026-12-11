/**
 * The desktop's S3-compatible bucket (Cloudflare R2, Backblaze B2, Supabase
 * Storage, Amazon S3, MinIO): the user pastes a bucket and an access key, the
 * app checks that it can list, write and delete there, and only then keeps the
 * keys in the OS-encrypted secret store. One bucket per computer; each
 * workspace then chooses whether to sync through it.
 *
 * Main-process only.
 */

import crypto from "crypto";
import { S3Store, validateS3Location, type S3Config } from "../../shared/sync/s3-store";
import { textBytes } from "../../shared/sync/store";
import type { S3ProviderId, S3SaveRequest, S3SaveResult, S3SyncStatus } from "../../shared/types/sync";
import { deleteToolSecrets, getToolJson, isAvailable, setToolJson } from "./secure-store";

const SECRET_KIND = "sync" as const;
const SECRET_ID = "s3";

interface SavedBucket extends S3Config {
  provider: S3ProviderId;
}

const fetchImpl = (input: string, init?: RequestInit) => fetch(input, init);

function loadBucket(): SavedBucket | null {
  try {
    const saved = getToolJson<SavedBucket>(SECRET_KIND, SECRET_ID, "bucket");
    return saved && saved.accessKeyId && saved.secretAccessKey && saved.bucket ? saved : null;
  } catch {
    return null;
  }
}

export function getS3Status(): Omit<S3SyncStatus, "connected"> {
  const b = loadBucket();
  return {
    available: isAvailable(),
    saved: !!b,
    provider: b?.provider ?? null,
    endpoint: b?.endpoint ?? null,
    region: b?.region ?? null,
    bucket: b?.bucket ?? null,
    prefix: b?.prefix ?? null,
    accessKeyHint: b ? b.accessKeyId.slice(-4) : null,
  };
}

/** Amazon S3 wants bucket.s3.region.amazonaws.com; every other service wants the bucket in the path. */
function toConfig(req: S3SaveRequest): SavedBucket {
  return {
    provider: req.provider,
    endpoint: req.endpoint.trim().replace(/\/+$/, ""),
    region: req.region.trim(),
    bucket: req.bucket.trim(),
    prefix: req.prefix.trim().replace(/^\/+|\/+$/g, ""),
    pathStyle: req.provider !== "aws",
    accessKeyId: req.accessKeyId.trim(),
    secretAccessKey: req.secretAccessKey.trim(),
  };
}

/** Plain words for what the check ran into. */
function explain(err: unknown): string {
  const code = (err as { code?: string }).code;
  const status = (err as { status?: number }).status;
  if (code === "NoSuchBucket") return "That bucket doesn't exist at this endpoint. Check the bucket name and region.";
  if (code === "SignatureDoesNotMatch" || code === "InvalidAccessKeyId" || status === 401) {
    return "The keys weren't accepted. Check the access key ID and secret.";
  }
  if (code === "AccessDenied" || status === 403) return "The keys work but can't read and write this bucket. Give them read and write access to it.";
  if (code === "AuthorizationHeaderMalformed" || code === "IllegalLocationConstraintException") return "The region doesn't match this bucket.";
  const message = err instanceof Error ? err.message : String(err);
  return /fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT/i.test(message) ? "Couldn't reach the endpoint. Check the address." : message;
}

/**
 * Check the bucket (list, write a small check file, delete it) and keep the
 * keys only if all of that works.
 */
export async function saveS3Bucket(req: S3SaveRequest): Promise<S3SaveResult> {
  if (!isAvailable()) return { status: "error", error: "This computer can't store the keys securely (no system keychain)." };
  const config = toConfig(req);
  if (!config.accessKeyId || !config.secretAccessKey) return { status: "error", error: "Fill in both keys." };
  const problem = validateS3Location(config);
  if (problem) return { status: "error", error: problem };

  try {
    const store = new S3Store(config, fetchImpl);
    await store.list("");
    const check = `cairn-check-${crypto.randomBytes(6).toString("hex")}.txt`;
    await store.put(check, textBytes("Cairn checks it can write here. Safe to delete."));
    await store.remove(check);
  } catch (err) {
    return { status: "error", error: explain(err) };
  }
  setToolJson(SECRET_KIND, SECRET_ID, "bucket", config);
  cached = null;
  return { status: "saved" };
}

/** Forget the bucket and keys on this computer. Nothing in the bucket is touched. */
export function forgetS3Bucket(): void {
  cached = null;
  deleteToolSecrets(SECRET_KIND, SECRET_ID);
}

let cached: { key: string; store: S3Store } | null = null;

/** The saved bucket as a SyncStore, or null when none is saved. */
export function getS3Store(): S3Store | null {
  const b = loadBucket();
  if (!b) {
    cached = null;
    return null;
  }
  const key = JSON.stringify([b.endpoint, b.region, b.bucket, b.prefix, b.pathStyle, b.accessKeyId, b.secretAccessKey]);
  if (cached?.key === key) return cached.store;
  try {
    cached = { key, store: new S3Store(b, fetchImpl) };
  } catch {
    cached = null;
  }
  return cached?.store ?? null;
}
