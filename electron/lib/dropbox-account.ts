/**
 * The desktop's Dropbox sign-in: "Sign in with Dropbox" opens the browser,
 * Dropbox sends the user back to a loopback page, and the tokens are kept in
 * the OS-encrypted secret store. One Dropbox account per computer; each
 * workspace then chooses whether to sync through it.
 *
 * OAuth 2 + PKCE, so no app secret ships in the app. The app key and redirect
 * URI live in shared/sync/dropbox-config.ts.
 *
 * Main-process only.
 */

import crypto from "crypto";
import { shell } from "electron";
import {
  DROPBOX_REDIRECT_PORT,
  DROPBOX_REDIRECT_URI,
  resolveDropboxAppKey,
} from "../../shared/sync/dropbox-config";
import {
  DropboxTokenSource,
  base64Url,
  buildAuthorizeUrl,
  exchangeCode,
  getCurrentAccount,
  revokeToken,
  type DropboxTokens,
} from "../../shared/sync/dropbox-oauth";
import { DropboxStore } from "../../shared/sync/dropbox-store";
import { startLoopbackListener, OAuthDeniedError, type LoopbackListener } from "./oauth-loopback";
import { deleteToolSecrets, getToolJson, isAvailable, setToolJson } from "./secure-store";

const SECRET_KIND = "sync" as const;
const SECRET_ID = "dropbox";

interface SavedAccount {
  tokens: DropboxTokens;
  email: string;
  displayName: string;
}

export interface DropboxStatus {
  /** The app has a Dropbox app key (the maintainer registered the app). */
  available: boolean;
  signedIn: boolean;
  email: string | null;
  displayName: string | null;
}

export type DropboxSignInResult =
  | { status: "signed-in"; email: string; displayName: string }
  | { status: "cancelled" }
  | { status: "error"; error: string };

function appKey(): string | null {
  return resolveDropboxAppKey(process.env.CAIRN_DROPBOX_APP_KEY);
}

const fetchImpl = (input: string, init?: RequestInit) => fetch(input, init);

function loadAccount(): SavedAccount | null {
  try {
    const saved = getToolJson<SavedAccount>(SECRET_KIND, SECRET_ID, "account");
    return saved && saved.tokens?.refreshToken ? saved : null;
  } catch {
    return null;
  }
}

function saveAccount(account: SavedAccount): void {
  setToolJson(SECRET_KIND, SECRET_ID, "account", account);
}

export function getDropboxStatus(): DropboxStatus {
  const account = loadAccount();
  return {
    available: !!appKey(),
    signedIn: !!account,
    email: account?.email || null,
    displayName: account?.displayName || null,
  };
}

let pendingListener: LoopbackListener | null = null;

/**
 * Run the whole browser sign-in. Resolves when the user finishes (or cancels)
 * in the browser. Starting again closes a sign-in that is still waiting.
 */
export async function signInWithDropbox(): Promise<DropboxSignInResult> {
  const key = appKey();
  if (!key) return { status: "error", error: "Dropbox sync isn't set up in this build yet." };
  if (!isAvailable()) {
    return { status: "error", error: "This computer can't store the Dropbox sign-in securely (no system keychain)." };
  }

  pendingListener?.close("Superseded by a newer sign-in.");
  pendingListener = null;

  let listener: LoopbackListener;
  try {
    listener = await startLoopbackListener({ port: DROPBOX_REDIRECT_PORT });
  } catch {
    return {
      status: "error",
      error: `Couldn't start the sign-in: port ${DROPBOX_REDIRECT_PORT} on this computer is in use. Close the app using it and try again.`,
    };
  }
  pendingListener = listener;

  const verifier = base64Url(crypto.randomBytes(32));
  const challenge = base64Url(crypto.createHash("sha256").update(verifier).digest());
  const state = base64Url(crypto.randomBytes(16));

  try {
    void shell.openExternal(buildAuthorizeUrl({ appKey: key, redirectUri: DROPBOX_REDIRECT_URI, codeChallenge: challenge, state }));
    const cb = await listener.waitForCallback;
    if (cb.state !== state) return { status: "error", error: "The sign-in response didn't match this request. Try again." };
    const tokens = await exchangeCode({ appKey: key, code: cb.code, codeVerifier: verifier, redirectUri: DROPBOX_REDIRECT_URI, fetch: fetchImpl });
    const who = await getCurrentAccount(tokens.accessToken, fetchImpl).catch(() => null);
    saveAccount({ tokens, email: who?.email ?? "", displayName: who?.displayName ?? "" });
    // The next sync builds its store from the new tokens.
    forgetStore();
    return { status: "signed-in", email: who?.email ?? "", displayName: who?.displayName ?? "" };
  } catch (err) {
    if (err instanceof OAuthDeniedError) return { status: "cancelled" };
    return { status: "error", error: err instanceof Error ? err.message : String(err) };
  } finally {
    listener.close();
    if (pendingListener === listener) pendingListener = null;
  }
}

/** Sign out: revoke on Dropbox's side (best effort) and delete the local tokens. */
export async function signOutOfDropbox(): Promise<void> {
  const account = loadAccount();
  forgetStore();
  if (account) {
    const key = appKey();
    let token = account.tokens.accessToken;
    if (key && Date.now() >= account.tokens.expiresAt) {
      token = await new DropboxTokenSource(account.tokens, { appKey: key, fetch: fetchImpl }).token().catch(() => token);
    }
    await revokeToken(token, fetchImpl);
  }
  deleteToolSecrets(SECRET_KIND, SECRET_ID);
}

let cached: { accountId: string; store: DropboxStore } | null = null;

/**
 * Drop the cached store (signed out or into another account). The transport's
 * caches are keyed by account and checked against Dropbox's revs, so they can stay.
 */
function forgetStore(): void {
  cached = null;
}

/** The signed-in Dropbox app folder as a SyncStore, or null when signed out. */
export function getDropboxStore(): DropboxStore | null {
  const key = appKey();
  const account = key ? loadAccount() : null;
  if (!key || !account) {
    forgetStore();
    return null;
  }
  if (cached && cached.accountId === account.tokens.accountId) return cached.store;
  const tokens = new DropboxTokenSource(account.tokens, {
    appKey: key,
    fetch: fetchImpl,
    onRefresh: (next) => {
      const latest = loadAccount();
      // Signed out (or into another account) while refreshing: don't bring the old tokens back.
      if (!latest || latest.tokens.accountId !== next.accountId) return;
      try {
        saveAccount({ ...latest, tokens: next });
      } catch (err) {
        console.error("[sync] couldn't save the refreshed Dropbox token:", err);
      }
    },
  });
  const store = new DropboxStore(account.tokens.accountId, tokens, fetchImpl);
  cached = { accountId: account.tokens.accountId, store };
  return store;
}
