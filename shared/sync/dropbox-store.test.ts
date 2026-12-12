import { describe, it, expect, beforeEach } from "vitest";
import { DropboxApiError, DropboxStore, dropboxApiArg, explainDropboxError } from "./dropbox-store";
import {
  DropboxAuthRevokedError,
  DropboxTokenSource,
  base64Url,
  buildAuthorizeUrl,
  exchangeCode,
  type FetchLike,
} from "./dropbox-oauth";
import { resolveDropboxAppKey, DROPBOX_MOBILE_REDIRECT_URI, DROPBOX_REDIRECT_URI } from "./dropbox-config";
import { publishOplog, readPeerOplogs, resetStoreCaches } from "./store-transport";
import { bytesText, textBytes } from "./store";
import type { OplogEntry } from "./engine";

/**
 * A fake Dropbox: enough of the HTTP API (list_folder, download, upload,
 * delete_v2, token) to run the sync transport against it, plus a log of
 * every request so tests can check what a tick costs.
 */
class FakeDropbox {
  files = new Map<string, { bytes: Uint8Array; rev: string }>();
  requests: { url: string; token: string }[] = [];
  validToken = "t1";
  pageSize = 1000;
  private rev = 0;

  fetch: FetchLike = async (url, init = {}) => {
    const headers = (init.headers ?? {}) as Record<string, string>;
    const token = (headers.Authorization ?? "").replace(/^Bearer /, "");
    this.requests.push({ url, token });
    const json = (status: number, body: unknown) =>
      new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    if (url.endsWith("/oauth2/token")) {
      const form = new URLSearchParams(String(init.body));
      if (form.get("grant_type") === "refresh_token") {
        if (form.get("refresh_token") !== "r1") return json(400, { error: "invalid_grant" });
        this.validToken = `t${Number(this.validToken.slice(1)) + 1}`;
        return json(200, { access_token: this.validToken, expires_in: 14400 });
      }
      return json(200, { access_token: "t1", refresh_token: "r1", expires_in: 14400, account_id: "dbid:abc" });
    }
    if (token !== this.validToken) return json(401, { error_summary: "expired_access_token/" });
    const endpoint = url.replace(/^https:\/\/[^/]+\/2\//, "");
    const arg = headers["Dropbox-API-Arg"] ? JSON.parse(headers["Dropbox-API-Arg"]) : init.body ? JSON.parse(String(init.body)) : {};
    switch (endpoint) {
      case "files/list_folder":
      case "files/list_folder/continue": {
        const dir = endpoint.endsWith("continue") ? JSON.parse(arg.cursor).dir : arg.path;
        const offset = endpoint.endsWith("continue") ? JSON.parse(arg.cursor).offset : 0;
        const prefix = dir ? `${dir}/` : "/";
        const names = new Set<string>();
        const entries: unknown[] = [];
        let found = !dir;
        for (const [p, f] of this.files) {
          if (!p.startsWith(prefix)) continue;
          found = true;
          const rest = p.slice(prefix.length);
          if (rest.includes("/")) {
            const folder = rest.split("/")[0];
            if (!names.has(folder)) entries.push({ ".tag": "folder", name: folder });
            names.add(folder);
          } else entries.push({ ".tag": "file", name: rest, rev: f.rev, size: f.bytes.byteLength });
        }
        if (!found) return json(409, { error_summary: "path/not_found/.." });
        const page = entries.slice(offset, offset + this.pageSize);
        const more = offset + this.pageSize < entries.length;
        return json(200, { entries: page, has_more: more, cursor: JSON.stringify({ dir, offset: offset + this.pageSize }) });
      }
      case "files/download": {
        const f = this.files.get(arg.path);
        if (!f) return json(409, { error_summary: "path/not_found/.." });
        return new Response(f.bytes as unknown as RequestInit["body"], { status: 200 });
      }
      case "files/upload": {
        const body = new Uint8Array(init.body as unknown as ArrayBufferLike);
        this.files.set(arg.path, { bytes: body, rev: `r${++this.rev}` });
        return json(200, { rev: `r${this.rev}` });
      }
      case "files/delete_v2": {
        let hit = false;
        for (const p of [...this.files.keys()]) {
          if (p === arg.path || p.startsWith(`${arg.path}/`)) {
            this.files.delete(p);
            hit = true;
          }
        }
        return hit ? json(200, {}) : json(409, { error_summary: "path_lookup/not_found/.." });
      }
    }
    return json(400, { error_summary: `unknown endpoint ${endpoint}` });
  };
}

function put(id: string): OplogEntry {
  return { hlc: "0000000003e8:0000:dev_a", origin: "dev_a", entity: "notes", entity_id: id, op: "put", payload: { id } };
}

function storeOn(fake: FakeDropbox): DropboxStore {
  const tokens = new DropboxTokenSource(
    { accessToken: fake.validToken, refreshToken: "r1", expiresAt: Date.now() + 3_600_000, accountId: "dbid:abc" },
    { appKey: "key", fetch: fake.fetch },
  );
  return new DropboxStore("dbid:abc", tokens, fake.fetch);
}

beforeEach(() => resetStoreCaches());

describe("DropboxStore", () => {
  it("writes, lists, reads and deletes files at the app folder root and one level down", async () => {
    const fake = new FakeDropbox();
    const store = storeOn(fake);
    await store.put("oplog-pc-ws1.ndjson", textBytes("a\n"));
    await store.put("blobs-ws1/abc.png", new Uint8Array([1, 2, 3]));
    expect([...fake.files.keys()].sort()).toEqual(["/blobs-ws1/abc.png", "/oplog-pc-ws1.ndjson"]);

    const top = await store.list("");
    expect(top.find((e) => e.name === "oplog-pc-ws1.ndjson")?.etag).toMatch(/^r\d+$/);
    expect(top.find((e) => e.name === "blobs-ws1")?.etag).toBe("");
    expect((await store.list("blobs-ws1")).map((e) => e.name)).toEqual(["blobs-ws1/abc.png"]);
    expect(await store.list("blobs-missing")).toEqual([]);

    expect(bytesText((await store.get("oplog-pc-ws1.ndjson"))!)).toBe("a\n");
    expect(await store.get("nope.ndjson")).toBeNull();

    expect(await store.remove("oplog-pc-ws1.ndjson")).toBe(true);
    expect(await store.remove("oplog-pc-ws1.ndjson")).toBe(false);
    await store.removeDir("blobs-ws1");
    await store.removeDir("blobs-ws1");
    expect(fake.files.size).toBe(0);
  });

  it("follows list pages until Dropbox says there are no more", async () => {
    const fake = new FakeDropbox();
    fake.pageSize = 2;
    const store = storeOn(fake);
    for (const n of ["a", "b", "c", "d", "e"]) await store.put(`${n}.json`, textBytes(n));
    expect((await store.list("")).map((e) => e.name).sort()).toEqual(["a.json", "b.json", "c.json", "d.json", "e.json"]);
  });

  it("refreshes an expired token once and retries the request", async () => {
    const fake = new FakeDropbox();
    const store = storeOn(fake);
    fake.validToken = "t5"; // Dropbox expired t1 early; a refresh mints t6
    await store.put("x.json", textBytes("x"));
    expect(fake.files.has("/x.json")).toBe(true);
    expect(fake.requests.filter((r) => r.url.endsWith("/oauth2/token"))).toHaveLength(1);
  });

  it("refuses names that could leave the app folder", async () => {
    const store = storeOn(new FakeDropbox());
    await expect(store.get("../secret")).rejects.toThrow(/Unsafe/);
    await expect(store.put("a/b/c", textBytes(""))).rejects.toThrow(/Unsafe/);
  });

  it("carries the sync protocol, with one list call on a quiet tick", async () => {
    const fake = new FakeDropbox();
    const mac = storeOn(fake);
    const pc = storeOn(fake);
    await publishOplog(mac, "mac", [put("from-mac")], "ws1");
    await publishOplog(pc, "pc", [put("from-pc")], "ws1");
    expect((await readPeerOplogs(pc, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["from-mac"]);
    expect((await readPeerOplogs(mac, "mac", "ws1")).map((e) => e.entity_id)).toEqual(["from-pc"]);

    fake.requests = [];
    await publishOplog(pc, "pc", [put("from-pc")], "ws1");
    await readPeerOplogs(pc, "pc", "ws1");
    expect(fake.requests.map((r) => r.url.replace(/^https:\/\/[^/]+\/2\//, ""))).toEqual(["files/list_folder"]);
  });

  it("escapes non-ASCII characters in the API argument header", () => {
    expect(dropboxApiArg({ path: "/café" })).toBe('{"path":"/caf\\u00e9"}');
    expect(JSON.parse(dropboxApiArg({ path: "/café" })).path).toBe("/café");
  });
});

describe("Dropbox sign-in", () => {
  it("asks for an offline token with PKCE and the app-folder scopes", () => {
    const url = new URL(buildAuthorizeUrl({ appKey: "key", redirectUri: DROPBOX_REDIRECT_URI, codeChallenge: "ch", state: "st" }));
    expect(url.origin + url.pathname).toBe("https://www.dropbox.com/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "key",
      response_type: "code",
      code_challenge: "ch",
      code_challenge_method: "S256",
      token_access_type: "offline",
      redirect_uri: "http://127.0.0.1:48765/callback",
      state: "st",
    });
    expect(url.searchParams.get("scope")?.split(" ")).toContain("files.content.write");
    expect(url.searchParams.has("client_secret")).toBe(false);
  });

  it("exchanges the code with the verifier and no secret", async () => {
    let sent = "";
    const fetchImpl: FetchLike = async (_url, init) => {
      sent = String(init?.body);
      return new Response(JSON.stringify({ access_token: "a", refresh_token: "r", expires_in: 100, account_id: "dbid:x" }), { status: 200 });
    };
    const tokens = await exchangeCode({ appKey: "key", code: "c", codeVerifier: "v", redirectUri: "http://127.0.0.1:48765/callback", fetch: fetchImpl, now: 1_000_000 });
    expect(tokens).toMatchObject({ accessToken: "a", refreshToken: "r", accountId: "dbid:x" });
    expect(tokens.expiresAt).toBeLessThan(1_000_000 + 100_000);
    const form = new URLSearchParams(sent);
    expect(form.get("code_verifier")).toBe("v");
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.has("client_secret")).toBe(false);
  });

  it("shares one refresh between callers and reports a revoked sign-in", async () => {
    const fake = new FakeDropbox();
    const saved: string[] = [];
    const source = new DropboxTokenSource(
      { accessToken: "t1", refreshToken: "r1", expiresAt: 0, accountId: "dbid:abc" },
      { appKey: "key", fetch: fake.fetch, onRefresh: (t) => saved.push(t.accessToken) },
    );
    const [a, b] = await Promise.all([source.token(), source.token()]);
    expect(a).toBe("t2");
    expect(b).toBe("t2");
    expect(saved).toEqual(["t2"]);

    const revoked = new DropboxTokenSource(
      { accessToken: "x", refreshToken: "gone", expiresAt: 0, accountId: "dbid:abc" },
      { appKey: "key", fetch: fake.fetch },
    );
    await expect(revoked.token()).rejects.toBeInstanceOf(DropboxAuthRevokedError);
  });

  it("encodes PKCE values as unpadded base64url", () => {
    expect(base64Url(new Uint8Array([251, 255, 191]))).toBe("-_-_");
    expect(base64Url(new Uint8Array([1]))).toBe("AQ");
  });

  it("uses an override key, else the built-in one, else reports none", () => {
    expect(resolveDropboxAppKey(" abc ")).toBe("abc");
    expect(resolveDropboxAppKey("")).toBe(resolveDropboxAppKey(undefined));
  });
});

describe("Dropbox on the iPhone", () => {
  it("signs in through an https redirect, which Dropbox requires", () => {
    expect(DROPBOX_MOBILE_REDIRECT_URI.startsWith("https://")).toBe(true);
    const url = new URL(buildAuthorizeUrl({ appKey: "key", redirectUri: DROPBOX_MOBILE_REDIRECT_URI, codeChallenge: "a+b/c", state: "s t" }));
    expect(url.searchParams.get("redirect_uri")).toBe(DROPBOX_MOBILE_REDIRECT_URI);
    expect(url.searchParams.get("code_challenge")).toBe("a+b/c");
    expect(url.searchParams.get("state")).toBe("s t");
  });

  it("explains Dropbox failures in plain words", () => {
    expect(explainDropboxError(new DropboxAuthRevokedError())).toMatch(/Sign in to Dropbox again/);
    expect(explainDropboxError(new DropboxApiError(409, "path/insufficient_space/.."))).toMatch(/Dropbox is full/);
    expect(explainDropboxError(new DropboxApiError(429, "too_many_requests"))).toMatch(/slow down/);
    expect(explainDropboxError(new TypeError("Network request failed"))).toBe("Couldn't reach Dropbox. Check your connection.");
    expect(explainDropboxError(new Error("something else"))).toBe("something else");
  });
});
