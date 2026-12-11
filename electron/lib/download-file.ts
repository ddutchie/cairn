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
}

export function downloadFile(url: string, dest: string, opts: DownloadOptions = {}): Promise<void> {
  const { onProgress, signal, maxRedirects = 5 } = opts;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Download cancelled"));
      return;
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const partial = `${dest}.part`;
    const cleanup = () => {
      try {
        fs.rmSync(partial, { force: true });
      } catch {
        /* already gone */
      }
    };

    const req = https.get(url, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        if (maxRedirects <= 0) {
          reject(new Error(`Too many redirects for ${url}`));
          return;
        }
        const next = new URL(res.headers.location, url).toString();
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

    const onAbort = () => {
      req.destroy(new Error("Download cancelled"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    req.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      cleanup();
      reject(err);
    });
    req.on("close", () => signal?.removeEventListener("abort", onAbort));
  });
}
