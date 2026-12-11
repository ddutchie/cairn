/**
 * Download a URL to a file over HTTPS, following redirects, with progress.
 * Writes to `<dest>.part` and renames on success, so a half-finished download
 * never looks installed. Used by the embeddings runtime and voice models.
 */
import * as fs from "fs";
import * as https from "https";
import * as path from "path";

export interface DownloadOptions {
  onProgress?: (loaded: number, total: number) => void;
  signal?: AbortSignal;
  /** Redirects to follow before giving up (default 5). */
  maxRedirects?: number;
  /** Give up when no bytes arrive for this long (default 60 s). */
  idleTimeoutMs?: number;
}

/**
 * Where a redirect points, resolved against the URL that sent it. Only HTTPS
 * is followed: `https.get` throws on any other protocol, and a downgrade
 * would let anyone on the network swap the file.
 */
export function resolveRedirect(location: string, from: string): string {
  const next = new URL(location, from);
  if (next.protocol !== "https:") throw new Error(`Refusing to follow a redirect to ${next.protocol}//${next.host}`);
  return next.toString();
}

/** A body that ends before its stated length is a cut-off download, not a file. */
export function isCompleteBody(loaded: number, contentLength: number): boolean {
  return contentLength <= 0 || loaded === contentLength;
}

export function downloadFile(url: string, dest: string, opts: DownloadOptions = {}): Promise<void> {
  const { onProgress, signal, maxRedirects = 5, idleTimeoutMs = 60_000 } = opts;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Download cancelled"));
      return;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const partial = `${dest}.part`;
    /** Set once this hop hands over to a redirect; the next hop owns the file and the timeout. */
    let handedOff = false;
    const cleanup = () => {
      if (handedOff) return;
      try {
        fs.rmSync(partial, { force: true });
      } catch {
        /* already gone */
      }
    };

    const req = https.get(url, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        // This hop is done: its timeout, errors and cleanup must not touch the next one.
        handedOff = true;
        req.setTimeout(0);
        signal?.removeEventListener("abort", onAbort);
        res.destroy();
        if (maxRedirects <= 0) {
          reject(new Error(`Too many redirects for ${url}`));
          return;
        }
        let next: string;
        try {
          next = resolveRedirect(res.headers.location, url);
        } catch (err) {
          reject(err);
          return;
        }
        downloadFile(next, dest, { ...opts, maxRedirects: maxRedirects - 1 }).then(resolve, reject);
        return;
      }
      if (status !== 200) {
        res.resume();
        reject(new Error(`Download failed: HTTP ${status} for ${url}`));
        return;
      }
      const total = parseInt(res.headers["content-length"] ?? "0", 10) || 0;
      let loaded = 0;
      const file = fs.createWriteStream(partial);
      res.on("data", (chunk: Buffer) => {
        loaded += chunk.length;
        onProgress?.(loaded, total);
      });
      res.on("error", (err) => {
        file.destroy();
        cleanup();
        reject(err);
      });
      file.on("error", (err) => {
        res.destroy();
        cleanup();
        reject(err);
      });
      file.on("finish", () => {
        file.close((err) => {
          if (err) {
            cleanup();
            reject(err);
            return;
          }
          if (!isCompleteBody(loaded, total)) {
            cleanup();
            reject(new Error(`Download ended early: got ${loaded} of ${total} bytes from ${url}`));
            return;
          }
          try {
            fs.renameSync(partial, dest);
            resolve();
          } catch (renameErr) {
            cleanup();
            reject(renameErr);
          }
        });
      });
      res.pipe(file);
    });

    req.setTimeout(idleTimeoutMs, () => {
      req.destroy(new Error(`Download stalled: nothing received for ${Math.round(idleTimeoutMs / 1000)} s from ${url}`));
    });

    const onAbort = () => {
      req.destroy(new Error("Download cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("error", (err) => {
      if (handedOff) return;
      signal?.removeEventListener("abort", onAbort);
      cleanup();
      reject(err);
    });
    req.on("close", () => signal?.removeEventListener("abort", onAbort));
  });
}
