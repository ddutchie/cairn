import { EventEmitter } from "events";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { PassThrough } from "stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Reply = { status: number; headers?: Record<string, string>; body?: Buffer; stall?: boolean; timeoutLater?: boolean };
const replies: Reply[] = [];
const requested: string[] = [];

vi.mock("https", () => ({
  get: (url: string, onResponse: (res: unknown) => void) => {
    requested.push(url);
    const req = new EventEmitter() as EventEmitter & {
      setTimeout: (ms: number, cb?: () => void) => void;
      destroy: (err?: Error) => void;
    };
    let timeoutCb: (() => void) | null = null;
    req.setTimeout = (ms, cb) => {
      timeoutCb = ms > 0 ? (cb ?? null) : null;
    };
    req.destroy = (err?: Error) => {
      setImmediate(() => req.emit("error", err ?? new Error("destroyed")));
    };
    const reply = replies.shift();
    setImmediate(() => {
      if (!reply) return;
      if (reply.stall) {
        timeoutCb?.();
        return;
      }
      const res = new PassThrough() as PassThrough & { statusCode: number; headers: Record<string, string> };
      res.statusCode = reply.status;
      res.headers = reply.headers ?? {};
      onResponse(res);
      // The redirect hop's idle timer firing after it has handed over.
      if (reply.timeoutLater) setImmediate(() => timeoutCb?.());
      if (reply.body) res.write(reply.body);
      res.end();
    });
    return req;
  },
}));

import { downloadFile, isCompleteBody, resolveRedirect } from "./download-file";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "dl-"));
  replies.length = 0;
  requested.length = 0;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("downloadFile helpers", () => {
  it("follows HTTPS redirects only", () => {
    expect(resolveRedirect("/a/b", "https://example.com/x")).toBe("https://example.com/a/b");
    expect(resolveRedirect("https://cdn.example.com/f", "https://example.com/x")).toBe("https://cdn.example.com/f");
    expect(() => resolveRedirect("http://example.com/f", "https://example.com/x")).toThrow(/redirect/);
  });

  it("knows a cut-off body", () => {
    expect(isCompleteBody(10, 10)).toBe(true);
    expect(isCompleteBody(10, 0)).toBe(true);
    expect(isCompleteBody(9, 10)).toBe(false);
  });
});

describe("downloadFile", () => {
  it("writes the file after a redirect", async () => {
    const body = Buffer.from("hello");
    replies.push({ status: 302, headers: { location: "https://cdn.example.com/f" } });
    replies.push({ status: 200, headers: { "content-length": "5" }, body });
    const dest = path.join(dir, "f.bin");
    await downloadFile("https://example.com/f", dest);
    expect(fs.readFileSync(dest, "utf8")).toBe("hello");
    expect(requested).toEqual(["https://example.com/f", "https://cdn.example.com/f"]);
  });

  it("rejects a redirect to plain HTTP instead of crashing", async () => {
    replies.push({ status: 302, headers: { location: "http://example.com/f" } });
    const dest = path.join(dir, "f.bin");
    await expect(downloadFile("https://example.com/f", dest)).rejects.toThrow(/redirect/);
    expect(fs.existsSync(dest)).toBe(false);
  });

  it("rejects a body shorter than its stated length and leaves nothing behind", async () => {
    replies.push({ status: 200, headers: { "content-length": "100" }, body: Buffer.from("short") });
    const dest = path.join(dir, "f.bin");
    await expect(downloadFile("https://example.com/f", dest)).rejects.toThrow(/ended early/);
    expect(fs.existsSync(dest)).toBe(false);
    expect(fs.existsSync(`${dest}.part`)).toBe(false);
  });

  it("gives up on a stalled connection", async () => {
    replies.push({ status: 200, stall: true });
    await expect(downloadFile("https://example.com/f", path.join(dir, "f.bin"), { idleTimeoutMs: 10 })).rejects.toThrow(
      /stalled/,
    );
  });

  it("a redirect hop's timeout doesn't touch the download it handed over to", async () => {
    replies.push({ status: 302, headers: { location: "https://cdn.example.com/f" }, timeoutLater: true });
    replies.push({ status: 200, headers: { "content-length": "5" }, body: Buffer.from("hello") });
    const dest = path.join(dir, "f.bin");
    await downloadFile("https://example.com/f", dest);
    expect(fs.readFileSync(dest, "utf8")).toBe("hello");
  });
});
