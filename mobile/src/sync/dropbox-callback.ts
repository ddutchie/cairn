/**
 * Read the redirect that ends the iPhone's Dropbox sign-in. Platform-free, so
 * it can be tested without the app.
 */

import { parseOAuthCallback } from "@cairn/shared/chat/oauth-callback";

export type DropboxCallback =
  | { kind: "code"; code: string }
  /** No code: the user said no on Dropbox's page, or closed it. */
  | { kind: "cancelled" }
  /** A code for some other sign-in, not the one this phone started. */
  | { kind: "mismatch" };

export function readDropboxCallback(url: string, expectedState: string): DropboxCallback {
  const cb = parseOAuthCallback(url);
  if (!cb) return { kind: "cancelled" };
  if (!expectedState || cb.state !== expectedState) return { kind: "mismatch" };
  return { kind: "code", code: cb.code };
}
