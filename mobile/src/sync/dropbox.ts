/**
 * The phone's Dropbox sign-in, the same kind the desktop has. "Sign in with
 * Dropbox" opens Dropbox's page in an in-app sheet; Dropbox sends the user
 * back through Cairn's https sign-in page, which hands the code to
 * cairn://oauth/callback, where the sheet catches it.
 *
 * OAuth 2 + PKCE, so no app secret ships in the app. The app key and both
 * redirect URIs live in shared/sync/dropbox-config.ts. One Dropbox account
 * per phone; the tokens live in the iOS keychain, readable after the first
 * unlock so the background sync can use them.
 */

import * as SecureStore from "expo-secure-store";
import * as ExpoCrypto from "expo-crypto";
import * as WebBrowser from "expo-web-browser";
import { fetch as expoFetch } from "expo/fetch";
import { OAUTH_REDIRECT_URI } from "@cairn/shared/chat/oauth-callback";
import { DROPBOX_MOBILE_REDIRECT_URI, resolveDropboxAppKey } from "@cairn/shared/sync/dropbox-config";
import {
  DropboxTokenSource,
  base64Url,
  buildAuthorizeUrl,
  exchangeCode,
  getCurrentAccount,
  revokeToken,
  type DropboxTokens,
  type FetchLike,
} from "@cairn/shared/sync/dropbox-oauth";
import { DropboxStore, explainDropboxError } from "@cairn/shared/sync/dropbox-store";
import { textBytes } from "@cairn/shared/sync/store";
import { resetStoreCaches } from "@cairn/shared/sync/store-transport";
import { readDropboxCallback } from "./dropbox-callback";

const SECRET_KEY = "sync.dropbox.account";
const SECRET_OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK };

interface SavedAccount {
  tokens: DropboxTokens;
  email: string;
  displayName: string;
}

export interface DropboxStatus {
  /** This build has a Dropbox app key (the maintainer registered the app). */
  available: boolean;
  signedIn: boolean;
  email: string | null;
  displayName: string | null;
}

export type DropboxSignInResult =
  | { status: "signed-in"; email: string; displayName: string }
  | { status: "cancelled" }
  | { status: "error"; error: string };

const fetchImpl: FetchLike = (input, init) => expoFetch(input, init as Parameters<typeof expoFetch>[1]) as unknown as Promise<Response>;

let loaded: SavedAccount | null | undefined;
let cached: { accountId: string; store: DropboxStore } | null = null;

async function loadAccount(): Promise<SavedAccount | null> {
  if (loaded !== undefined) return loaded;
  try {
    const raw = await SecureStore.getItemAsync(SECRET_KEY, SECRET_OPTS);
    const parsed = raw ? (JSON.parse(raw) as SavedAccount) : null;
    loaded = parsed?.tokens?.refreshToken && parsed.tokens.accountId ? parsed : null;
  } catch {
    // Keychain locked (a background run before the first unlock): try again next time.
    return null;
  }
  return loaded;
}

async function saveAccount(account: SavedAccount): Promise<void> {
  await SecureStore.setItemAsync(SECRET_KEY, JSON.stringify(account), SECRET_OPTS);
  loaded = account;
}

export async function getDropboxStatus(): Promise<DropboxStatus> {
  const account = await loadAccount();
  return {
    available: !!resolveDropboxAppKey(),
    signedIn: !!account,
    email: account?.email || null,
    displayName: account?.displayName || null,
  };
}

let signingIn = false;

/** Run the whole sign-in. Resolves when the user finishes or closes Dropbox's page. */
export async function signInWithDropbox(): Promise<DropboxSignInResult> {
  const key = resolveDropboxAppKey();
  if (!key) return { status: "error", error: "Dropbox sign-in isn't set up in this version of Cairn yet." };
  if (signingIn) return { status: "error", error: "A Dropbox sign-in is already open." };
  signingIn = true;
  try {
    const verifier = base64Url(ExpoCrypto.getRandomBytes(32));
    const challenge = base64Url(
      new Uint8Array(await ExpoCrypto.digest(ExpoCrypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(textBytes(verifier)))),
    );
    const state = base64Url(ExpoCrypto.getRandomBytes(16));
    const authorizeUrl = buildAuthorizeUrl({ appKey: key, redirectUri: DROPBOX_MOBILE_REDIRECT_URI, codeChallenge: challenge, state });

    let result: WebBrowser.WebBrowserAuthSessionResult;
    try {
      result = await WebBrowser.openAuthSessionAsync(authorizeUrl, OAUTH_REDIRECT_URI);
    } catch (e) {
      return { status: "error", error: e instanceof Error ? e.message : String(e) };
    }
    if (result.type !== "success" || !("url" in result)) return { status: "cancelled" };

    const cb = readDropboxCallback(result.url, state);
    if (cb.kind === "cancelled") return { status: "cancelled" };
    if (cb.kind === "mismatch") return { status: "error", error: "The sign-in response didn't match this request. Try again." };

    const tokens = await exchangeCode({
      appKey: key,
      code: cb.code,
      codeVerifier: verifier,
      redirectUri: DROPBOX_MOBILE_REDIRECT_URI,
      fetch: fetchImpl,
    });
    const who = await getCurrentAccount(tokens.accessToken, fetchImpl).catch(() => null);
    try {
      await saveAccount({ tokens, email: who?.email ?? "", displayName: who?.displayName ?? "" });
    } catch {
      return { status: "error", error: "This phone couldn't keep the Dropbox sign-in in its keychain." };
    }
    // The next sync builds its store from the new tokens.
    cached = null;
    return { status: "signed-in", email: who?.email ?? "", displayName: who?.displayName ?? "" };
  } catch (err) {
    return { status: "error", error: explainDropboxError(err) };
  } finally {
    signingIn = false;
  }
}

/**
 * Sign out on this phone: revoke the token on Dropbox's side (best effort) and
 * delete it here. Nothing in the Dropbox folder is touched.
 */
export async function signOutOfDropbox(): Promise<void> {
  const account = await loadAccount();
  if (cached) resetStoreCaches(cached.store);
  cached = null;
  if (account) {
    const key = resolveDropboxAppKey();
    let token = account.tokens.accessToken;
    if (key && Date.now() >= account.tokens.expiresAt) {
      token = await new DropboxTokenSource(account.tokens, { appKey: key, fetch: fetchImpl }).token().catch(() => token);
    }
    await revokeToken(token, fetchImpl);
  }
  await SecureStore.deleteItemAsync(SECRET_KEY, SECRET_OPTS);
  loaded = null;
}

/** The signed-in Dropbox app folder as a SyncStore, or null when signed out. */
export async function getDropboxStore(): Promise<DropboxStore | null> {
  const key = resolveDropboxAppKey();
  const account = key ? await loadAccount() : null;
  if (!key || !account) {
    cached = null;
    return null;
  }
  if (cached?.accountId === account.tokens.accountId) return cached.store;
  const tokens = new DropboxTokenSource(account.tokens, {
    appKey: key,
    fetch: fetchImpl,
    onRefresh: (next) => {
      void (async () => {
        const latest = await loadAccount();
        // Signed out (or into another account) while refreshing: don't bring the old tokens back.
        if (!latest || latest.tokens.accountId !== next.accountId) return;
        await saveAccount({ ...latest, tokens: next });
      })().catch((err) => console.warn("[sync] couldn't save the refreshed Dropbox token:", err));
    },
  });
  const store = new DropboxStore(account.tokens.accountId, tokens, fetchImpl);
  cached = { accountId: account.tokens.accountId, store };
  return store;
}
