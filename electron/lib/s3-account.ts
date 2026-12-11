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
import {
  S3Store,
  checkS3Store,
  s3ConfigFromRequest,
  validateS3Location,
  type SavedS3Bucket as SavedBucket,
} from "../../shared/sync/s3-store";
import type { S3SaveRequest, S3SaveResult, S3SyncStatus } from "../../shared/types/sync";
import { deleteToolSecrets, getToolJson, isAvailable, setToolJson } from "./secure-store";

const SECRET_KIND = "sync" as const;
const SECRET_ID = "s3";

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

/**
 * Check the bucket (list, write a small check file, delete it) and keep the
 * keys only if all of that works.
 */
export async function saveS3Bucket(req: S3SaveRequest): Promise<S3SaveResult> {
  if (!isAvailable()) return { status: "error", error: "This computer can't store the keys securely (no system keychain)." };
  const config = s3ConfigFromRequest(req);
  if (!config.accessKeyId || !config.secretAccessKey) return { status: "error", error: "Fill in both keys." };
  const problem = validateS3Location(config);
  if (problem) return { status: "error", error: problem };

  const failure = await checkS3Store(new S3Store(config, fetchImpl), `cairn-check-${crypto.randomBytes(6).toString("hex")}.txt`);
  if (failure) return { status: "error", error: failure };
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
