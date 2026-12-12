/**
 * Dropbox sync settings that ship with the app.
 *
 * Cairn signs in to Dropbox with OAuth 2 + PKCE, so the app only needs a public
 * app key. There is no app secret anywhere in the client.
 *
 * Before Dropbox sync can be used, the maintainer registers ONE Dropbox app at
 * https://www.dropbox.com/developers/apps and pastes its app key below (or sets
 * CAIRN_DROPBOX_APP_KEY for a local build):
 *   - Access type: "App folder" (Cairn only ever sees Apps/<app name>/).
 *   - Permissions: the four scopes in DROPBOX_SCOPES.
 *   - OAuth 2 redirect URIs: DROPBOX_REDIRECT_URI (desktop) and
 *     DROPBOX_MOBILE_REDIRECT_URI (iPhone), both exactly.
 *   - "Allow public clients (Implicit Grant & PKCE)": on.
 * A new app is in development status (up to 500 users) until Dropbox approves
 * it for production.
 *
 * While the key is empty the app shows Dropbox as not available yet and every
 * other kind of sync keeps working.
 *
 * Platform-free (no Node or React Native imports).
 */

import { OAUTH_BOUNCE_URI } from "../chat/oauth-callback";

/** The registered Dropbox app key. Empty until the app is registered. */
export const DROPBOX_APP_KEY = "504hvlkc6kve7nk";

/** Fixed loopback port, because Dropbox only accepts a pre-registered redirect URI. */
export const DROPBOX_REDIRECT_PORT = 48765;

/** The redirect URI to register on the Dropbox app, character for character. */
export const DROPBOX_REDIRECT_URI = `http://127.0.0.1:${DROPBOX_REDIRECT_PORT}/callback`;

/**
 * The iPhone's redirect URI. Dropbox only accepts https (or localhost)
 * redirects, so the phone uses the same https page the iPhone's MCP sign-in
 * uses: it forwards the code to cairn://oauth/callback, which the in-app
 * sign-in sheet catches.
 */
export const DROPBOX_MOBILE_REDIRECT_URI = OAUTH_BOUNCE_URI;

/** The permissions Cairn asks for. All of them are limited to the app folder. */
export const DROPBOX_SCOPES = [
  "account_info.read",
  "files.metadata.read",
  "files.content.read",
  "files.content.write",
] as const;

/**
 * The app key to use: a non-empty override (an environment variable on
 * desktop) wins over the built-in key. Null when neither is set.
 */
export function resolveDropboxAppKey(override?: string | null): string | null {
  const key = (override ?? "").trim() || DROPBOX_APP_KEY.trim();
  return key || null;
}
