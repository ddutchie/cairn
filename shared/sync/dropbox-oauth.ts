/**
 * Dropbox OAuth 2 with PKCE: the authorize URL, the code exchange, token
 * refresh, revoke, and a token source that refreshes the short-lived access
 * token on demand.
 *
 * No app secret is used anywhere: Dropbox lets a public client prove itself with
 * the PKCE code verifier instead. Hashing the verifier and opening the browser
 * are platform work, so the caller supplies the challenge and the redirect.
 *
 * Platform-free (plain `fetch`), so the phone can reuse it.
 */

import { DROPBOX_SCOPES } from "./dropbox-config";

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const DROPBOX_AUTHORIZE_URL = "https://www.dropbox.com/oauth2/authorize";
export const DROPBOX_TOKEN_URL = "https://api.dropboxapi.com/oauth2/token";
export const DROPBOX_API = "https://api.dropboxapi.com/2";

/** What Cairn keeps after sign-in. The refresh token does not expire. */
export interface DropboxTokens {
  accessToken: string;
  refreshToken: string;
  /** Epoch ms after which the access token must be refreshed. */
  expiresAt: number;
  accountId: string;
}

export interface DropboxAccount {
  accountId: string;
  email: string;
  displayName: string;
}

/** Dropbox refused the refresh token (revoked, or the app was unlinked). Sign in again. */
export class DropboxAuthRevokedError extends Error {
  readonly revoked = true;
  constructor(message = "Dropbox sign-in has expired. Sign in again.") {
    super(message);
    this.name = "DropboxAuthRevokedError";
  }
}

/** Base64url without padding, as PKCE uses for the verifier and the challenge. */
export function base64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * `a=1&b=2`, percent-encoded. Built by hand because the iPhone's JavaScript
 * engine doesn't fully implement URL and URLSearchParams.
 */
export function formEncode(fields: Record<string, string>): string {
  return Object.entries(fields)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
}

export function buildAuthorizeUrl(opts: {
  appKey: string;
  redirectUri: string;
  /** base64url(SHA-256(verifier)). */
  codeChallenge: string;
  state: string;
}): string {
  return `${DROPBOX_AUTHORIZE_URL}?${formEncode({
    client_id: opts.appKey,
    response_type: "code",
    redirect_uri: opts.redirectUri,
    code_challenge: opts.codeChallenge,
    code_challenge_method: "S256",
    // "offline" returns a refresh token, so the user signs in once.
    token_access_type: "offline",
    scope: DROPBOX_SCOPES.join(" "),
    state: opts.state,
  })}`;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  account_id?: string;
  error?: string;
  error_description?: string;
}

async function postToken(fetchImpl: FetchLike, form: Record<string, string>): Promise<TokenResponse> {
  const res = await fetchImpl(DROPBOX_TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: formEncode(form),
  });
  let body: TokenResponse = {};
  try {
    body = (await res.json()) as TokenResponse;
  } catch {
    /* non-JSON error page */
  }
  if (!res.ok || !body.access_token) {
    const why = body.error_description || body.error || `HTTP ${res.status}`;
    if (body.error === "invalid_grant") throw new DropboxAuthRevokedError(`Dropbox sign-in failed: ${why}`);
    throw new Error(`Dropbox sign-in failed: ${why}`);
  }
  return body;
}

/** Keep a margin so a token never expires between the check and the request. */
const EXPIRY_MARGIN_MS = 60_000;

function expiresAtFrom(expiresIn: number | undefined, now: number): number {
  // Dropbox issues 4-hour tokens; assume that if the field is missing.
  const seconds = typeof expiresIn === "number" && expiresIn > 0 ? expiresIn : 4 * 60 * 60;
  return now + seconds * 1000 - EXPIRY_MARGIN_MS;
}

/** Trade the authorization code for tokens (PKCE: the verifier stands in for a secret). */
export async function exchangeCode(opts: {
  appKey: string;
  code: string;
  codeVerifier: string;
  redirectUri: string;
  fetch: FetchLike;
  now?: number;
}): Promise<DropboxTokens> {
  const body = await postToken(opts.fetch, {
    grant_type: "authorization_code",
    code: opts.code,
    code_verifier: opts.codeVerifier,
    client_id: opts.appKey,
    redirect_uri: opts.redirectUri,
  });
  if (!body.refresh_token || !body.account_id) {
    throw new Error("Dropbox sign-in failed: the response had no refresh token.");
  }
  return {
    accessToken: body.access_token!,
    refreshToken: body.refresh_token,
    expiresAt: expiresAtFrom(body.expires_in, opts.now ?? Date.now()),
    accountId: body.account_id,
  };
}

/** A new access token from the refresh token. */
export async function refreshAccessToken(opts: {
  appKey: string;
  refreshToken: string;
  fetch: FetchLike;
  now?: number;
}): Promise<{ accessToken: string; expiresAt: number }> {
  const body = await postToken(opts.fetch, {
    grant_type: "refresh_token",
    refresh_token: opts.refreshToken,
    client_id: opts.appKey,
  });
  return { accessToken: body.access_token!, expiresAt: expiresAtFrom(body.expires_in, opts.now ?? Date.now()) };
}

/** Revoke the token on Dropbox's side (sign out). Best effort: a dead token is already revoked. */
export async function revokeToken(accessToken: string, fetchImpl: FetchLike): Promise<void> {
  try {
    await fetchImpl(`${DROPBOX_API}/auth/token/revoke`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    /* offline: the local tokens are deleted anyway */
  }
}

/** Who signed in, for the settings screen ("Signed in as …"). */
export async function getCurrentAccount(accessToken: string, fetchImpl: FetchLike): Promise<DropboxAccount> {
  const res = await fetchImpl(`${DROPBOX_API}/users/get_current_account`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`Dropbox account lookup failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account_id: string; email?: string; name?: { display_name?: string } };
  return { accountId: body.account_id, email: body.email ?? "", displayName: body.name?.display_name ?? "" };
}

/**
 * Hands out a valid access token, refreshing it when it is close to expiry or
 * when a request was refused with 401. Concurrent callers share one refresh.
 * `onRefresh` lets the caller persist the new token.
 */
export class DropboxTokenSource {
  private tokens: DropboxTokens;
  private inflight: Promise<string> | null = null;

  constructor(
    tokens: DropboxTokens,
    private readonly opts: {
      appKey: string;
      fetch: FetchLike;
      onRefresh?: (tokens: DropboxTokens) => void;
      now?: () => number;
    },
  ) {
    this.tokens = { ...tokens };
  }

  get accountId(): string {
    return this.tokens.accountId;
  }

  private now(): number {
    return this.opts.now ? this.opts.now() : Date.now();
  }

  /** A token that is valid now. `force` refreshes even if it looks fresh (after a 401). */
  async token(force = false): Promise<string> {
    if (!force && this.now() < this.tokens.expiresAt) return this.tokens.accessToken;
    if (!this.inflight) {
      this.inflight = (async () => {
        try {
          const next = await refreshAccessToken({
            appKey: this.opts.appKey,
            refreshToken: this.tokens.refreshToken,
            fetch: this.opts.fetch,
            now: this.now(),
          });
          this.tokens = { ...this.tokens, ...next };
          this.opts.onRefresh?.({ ...this.tokens });
          return next.accessToken;
        } finally {
          this.inflight = null;
        }
      })();
    }
    return this.inflight;
  }
}
