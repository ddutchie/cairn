/**
 * The phone's own S3-compatible bucket (Cloudflare R2, Backblaze B2, Supabase
 * Storage, Amazon S3, MinIO), the same kind the desktop can sync through.
 *
 * One bucket per phone. The user pastes the bucket and an access key; Cairn
 * checks it can list, write and delete there before it keeps anything, and
 * keeps the whole bucket entry (keys included) in the iOS keychain. It is
 * readable after the first unlock so the background sync can use it.
 *
 * Each workspace on the phone remembers where it syncs (`source_via.<id>` in
 * the meta DB): "s3" for one found in the bucket, nothing for iCloud.
 */

import * as SecureStore from "expo-secure-store";
import * as ExpoCrypto from "expo-crypto";
import { fetch as expoFetch } from "expo/fetch";
import {
  S3Store,
  checkS3Store,
  s3ConfigFromRequest,
  validateS3Location,
  type FetchLike,
  type SavedS3Bucket,
  type Sha256,
} from "@cairn/shared/sync/s3-store";
import { resetStoreCaches } from "@cairn/shared/sync/store-transport";
import type { S3ProviderId, S3SaveRequest } from "@cairn/shared/types/sync";
import { deleteMeta, getMeta, setMeta } from "@/db";

const SECRET_KEY = "sync.s3.bucket";
const SECRET_OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

export type SourceVia = "icloud" | "s3";

const viaKey = (workspaceId: string) => `source_via.${workspaceId}`;

/** Where a workspace on this phone syncs. */
export function getSourceVia(workspaceId: string): SourceVia {
  return getMeta(viaKey(workspaceId)) === "s3" ? "s3" : "icloud";
}

/** Remember where a workspace syncs. */
export function setSourceVia(workspaceId: string, via: SourceVia): void {
  setMeta(viaKey(workspaceId), via);
}

/** Forget where a removed workspace synced. */
export function forgetSourceVia(workspaceId: string): void {
  deleteMeta(viaKey(workspaceId));
}

/** SHA-256 through the native expo-crypto (Hermes has no Web Crypto). */
const nativeSha256: Sha256 = async (data) =>
  new Uint8Array(await ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(data)));

/** expo/fetch sends Uint8Array bodies and reads arrayBuffer() natively. */
const fetchImpl: FetchLike = (input, init) => expoFetch(input, init as Parameters<typeof expoFetch>[1]) as unknown as Promise<Response>;

let loaded: SavedS3Bucket | null | undefined;
let cached: { key: string; store: S3Store } | null = null;

/** The saved bucket (keys included), or null. Read from the keychain once per launch. */
export async function loadBucket(): Promise<SavedS3Bucket | null> {
  if (loaded !== undefined) return loaded;
  try {
    const raw = await SecureStore.getItemAsync(SECRET_KEY, SECRET_OPTS);
    const parsed = raw ? (JSON.parse(raw) as SavedS3Bucket) : null;
    loaded = parsed && parsed.accessKeyId && parsed.secretAccessKey && parsed.bucket ? parsed : null;
  } catch {
    // Keychain locked (a background run before the first unlock): try again next time.
    return null;
  }
  return loaded;
}

/** What the settings screen shows about the saved bucket (never the secret). */
export interface BucketSummary {
  provider: S3ProviderId;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  accessKeyHint: string;
}

export async function bucketSummary(): Promise<BucketSummary | null> {
  const b = await loadBucket();
  return b
    ? {
        provider: b.provider,
        endpoint: b.endpoint,
        region: b.region,
        bucket: b.bucket,
        prefix: b.prefix ?? "",
        accessKeyHint: b.accessKeyId.slice(-4),
      }
    : null;
}

/** A short name for the bucket ("notes/cairn"), for labels. */
export function bucketLabel(b: Pick<BucketSummary, "bucket" | "prefix">): string {
  return b.prefix ? `${b.bucket}/${b.prefix}` : b.bucket;
}

/** The saved bucket as a SyncStore, or null when none is saved. */
export async function getBucketStore(): Promise<S3Store | null> {
  const b = await loadBucket();
  if (!b) {
    cached = null;
    return null;
  }
  const key = JSON.stringify([b.endpoint, b.region, b.bucket, b.prefix, b.pathStyle, b.accessKeyId, b.secretAccessKey]);
  if (cached?.key === key) return cached.store;
  try {
    cached = { key, store: new S3Store(b, fetchImpl, () => new Date(), nativeSha256) };
  } catch {
    cached = null;
  }
  return cached?.store ?? null;
}

/**
 * Check the bucket (list, write a small check file, delete it) and keep it
 * only if all of that works. Returns null when saved, or the problem.
 */
export async function saveBucket(req: S3SaveRequest): Promise<string | null> {
  const config = s3ConfigFromRequest(req);
  if (!config.accessKeyId || !config.secretAccessKey) return "Fill in both keys.";
  const problem = validateS3Location(config);
  if (problem) return problem;
  const store = new S3Store(config, fetchImpl, () => new Date(), nativeSha256);
  const failure = await checkS3Store(store, `cairn-check-${ExpoCrypto.randomUUID()}.txt`);
  if (failure) return failure;
  try {
    await SecureStore.setItemAsync(SECRET_KEY, JSON.stringify(config), SECRET_OPTS);
  } catch {
    return "This phone couldn't keep the keys in its keychain.";
  }
  loaded = config;
  cached = null;
  return null;
}

/** Forget the bucket and its keys on this phone. Nothing in the bucket is touched. */
export async function forgetBucket(): Promise<void> {
  const store = await getBucketStore();
  if (store) resetStoreCaches(store);
  await SecureStore.deleteItemAsync(SECRET_KEY, SECRET_OPTS);
  loaded = null;
  cached = null;
}
