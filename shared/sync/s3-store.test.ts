import { describe, it, expect, beforeEach } from "vitest";
import { createHash, createHmac } from "node:crypto";
import {
  S3ApiError,
  S3Store,
  checkS3Store,
  explainS3Error,
  hmacSha256,
  parseListObjects,
  s3ConfigFromRequest,
  presetEndpoint,
  sha256Hex,
  signV4,
  uriEncode,
  validateS3Location,
  type FetchLike,
  type S3Config,
} from "./s3-store";
import { publishOplog, readPeerOplogs, resetStoreCaches } from "./store-transport";
import { bytesText, textBytes } from "./store";
import { MemoryStore } from "./memory-store";
import type { OplogEntry } from "./engine";

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * A fake path-style S3 bucket: ListObjectsV2 (prefix, delimiter, paging),
 * GET, HEAD, PUT and DELETE, plus a log of every request so tests can check
 * what a tick costs. It refuses unsigned requests and payload hashes that
 * don't match the body.
 */
class FakeS3 {
  objects = new Map<string, { bytes: Uint8Array; etag: string }>();
  requests: { method: string; url: URL }[] = [];
  pageSize = 1000;
  private version = 0;

  constructor(readonly bucket = "notes") {}

  fetch: FetchLike = async (input, init = {}) => {
    const url = new URL(input);
    const method = init.method ?? "GET";
    const headers = (init.headers ?? {}) as Record<string, string>;
    this.requests.push({ method, url });
    const body = init.body ? new Uint8Array(init.body as Uint8Array) : new Uint8Array();
    if (!/^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/.test(headers.authorization ?? "")) {
      return new Response("<Error><Code>AccessDenied</Code><Message>Unsigned</Message></Error>", { status: 403 });
    }
    if (headers["x-amz-content-sha256"] !== (await sha256Hex(body))) {
      return new Response("<Error><Code>XAmzContentSHA256Mismatch</Code></Error>", { status: 400 });
    }
    const [, bucket, ...rest] = url.pathname.split("/");
    if (bucket !== this.bucket) return new Response("<Error><Code>NoSuchBucket</Code></Error>", { status: 404 });
    const key = decodeURIComponent(rest.join("/"));

    if (!key && method === "GET") {
      const prefix = url.searchParams.get("prefix") ?? "";
      const start = Number(url.searchParams.get("continuation-token") ?? 0);
      const keys = [...this.objects.keys()].filter((k) => k.startsWith(prefix) && !k.slice(prefix.length).includes("/")).sort();
      const page = keys.slice(start, start + this.pageSize);
      const more = start + this.pageSize < keys.length;
      const contents = page
        .map((k) => `<Contents><Key>${xml(k)}</Key><ETag>&quot;${this.objects.get(k)!.etag}&quot;</ETag><Size>${this.objects.get(k)!.bytes.byteLength}</Size></Contents>`)
        .join("");
      return new Response(
        `<?xml version="1.0"?><ListBucketResult><IsTruncated>${more}</IsTruncated>${contents}${more ? `<NextContinuationToken>${start + this.pageSize}</NextContinuationToken>` : ""}</ListBucketResult>`,
        { status: 200 },
      );
    }
    const obj = this.objects.get(key);
    switch (method) {
      case "GET":
        return obj ? new Response(obj.bytes as unknown as ConstructorParameters<typeof Response>[0], { status: 200 }) : new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      case "HEAD":
        return new Response(null, { status: obj ? 200 : 404 });
      case "PUT":
        this.objects.set(key, { bytes: body, etag: `e${++this.version}` });
        return new Response(null, { status: 200 });
      case "DELETE":
        this.objects.delete(key);
        return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 405 });
  };
}

const config: S3Config = {
  endpoint: "https://acct.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "notes",
  prefix: "cairn",
  pathStyle: true,
  accessKeyId: "AKID",
  secretAccessKey: "secret",
};

function put(id: string): OplogEntry {
  return { hlc: "0000000003e8:0000:dev_a", origin: "dev_a", entity: "notes", entity_id: id, op: "put", payload: { id } };
}

beforeEach(() => resetStoreCaches());

describe("SigV4 signing", () => {
  it("matches AWS's published example (GET /test.txt with a Range header)", async () => {
    const headers = await signV4({
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
      headers: { range: "bytes=0-9" },
      payloadHash: await sha256Hex(""),
      region: "us-east-1",
      credentials: { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
      now: new Date("2013-05-24T00:00:00Z"),
    });
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
    );
    expect(headers["x-amz-date"]).toBe("20130524T000000Z");
    expect(headers.host).toBeUndefined();
  });

  it("signs the same with a SHA-256 that isn't Web Crypto (the phone's)", async () => {
    const nodeSha256 = async (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest());
    const headers = await signV4({
      method: "GET",
      url: new URL("https://examplebucket.s3.amazonaws.com/test.txt"),
      headers: { range: "bytes=0-9" },
      payloadHash: await sha256Hex("", nodeSha256),
      region: "us-east-1",
      credentials: { accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" },
      now: new Date("2013-05-24T00:00:00Z"),
      sha256: nodeSha256,
    });
    expect(headers.authorization).toMatch(/Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41$/);
  });

  it("computes HMAC-SHA256 like Node, for short and over-long keys", async () => {
    for (const key of [new Uint8Array([1, 2, 3]), new Uint8Array(64).fill(7), new Uint8Array(100).fill(9)]) {
      const expected = createHmac("sha256", key).update("what do ya want for nothing?").digest("hex");
      const mac = await hmacSha256(key, "what do ya want for nothing?");
      expect(Buffer.from(mac).toString("hex")).toBe(expected);
    }
  });

  it("encodes like RFC 3986, keeping / only in paths", () => {
    expect(uriEncode("a b/c~d+é", true)).toBe("a%20b/c~d%2B%C3%A9");
    expect(uriEncode("a/b", false)).toBe("a%2Fb");
  });
});

describe("S3Store", () => {
  it("writes, lists, reads and deletes files under its folder, one level down too", async () => {
    const s3 = new FakeS3();
    const store = new S3Store(config, s3.fetch);
    await store.put("oplog-pc-ws1.ndjson", textBytes("one\n"));
    await store.put("blobs-ws1/abc.png", textBytes("png"));
    expect([...s3.objects.keys()].sort()).toEqual(["cairn/blobs-ws1/abc.png", "cairn/oplog-pc-ws1.ndjson"]);

    expect((await store.list("")).map((e) => e.name)).toEqual(["oplog-pc-ws1.ndjson"]);
    expect((await store.list("blobs-ws1")).map((e) => e.name)).toEqual(["blobs-ws1/abc.png"]);
    expect((await store.list("blobs-none")).length).toBe(0);
    expect(bytesText((await store.get("oplog-pc-ws1.ndjson"))!)).toBe("one\n");
    expect(await store.get("missing.json")).toBeNull();

    expect(await store.remove("oplog-pc-ws1.ndjson")).toBe(true);
    expect(await store.remove("oplog-pc-ws1.ndjson")).toBe(false);
    await store.removeDir("blobs-ws1");
    expect(s3.objects.size).toBe(0);
  });

  it("follows list pages until the bucket says there are no more", async () => {
    const s3 = new FakeS3();
    s3.pageSize = 2;
    const store = new S3Store(config, s3.fetch);
    for (const n of ["a", "b", "c", "d", "e"]) await store.put(`${n}.json`, textBytes(n));
    expect((await store.list("")).map((e) => e.name)).toEqual(["a.json", "b.json", "c.json", "d.json", "e.json"]);
  });

  it("reports the service's error code", async () => {
    const store = new S3Store({ ...config, bucket: "other" }, new FakeS3().fetch);
    await expect(store.list("")).rejects.toMatchObject({ status: 404, code: "NoSuchBucket" });
    await expect(store.list("")).rejects.toBeInstanceOf(S3ApiError);
  });

  it("refuses names that could leave its folder", async () => {
    const store = new S3Store(config, new FakeS3().fetch);
    await expect(store.put("../x.json", textBytes("x"))).rejects.toThrow(/Unsafe/);
    await expect(store.put("a/b/c.json", textBytes("x"))).rejects.toThrow(/Unsafe/);
  });

  it("carries the sync protocol, with one list call on a quiet tick", async () => {
    const s3 = new FakeS3();
    const mac = new S3Store(config, s3.fetch);
    const pc = new S3Store(config, s3.fetch);
    await publishOplog(mac, "mac", [put("from-mac")], "ws1");
    await publishOplog(pc, "pc", [put("from-pc")], "ws1");
    expect((await readPeerOplogs(pc, "pc", "ws1")).map((e) => e.entity_id)).toEqual(["from-mac"]);
    expect((await readPeerOplogs(mac, "mac", "ws1")).map((e) => e.entity_id)).toEqual(["from-pc"]);

    s3.requests = [];
    await publishOplog(pc, "pc", [put("from-pc")], "ws1");
    await readPeerOplogs(pc, "pc", "ws1");
    expect(s3.requests.map((r) => `${r.method} ${r.url.searchParams.get("list-type") ? "list" : r.url.pathname}`)).toEqual(["GET list"]);
  });

  it("builds path-style and virtual-hosted addresses, and an id per bucket and folder", async () => {
    const seen: string[] = [];
    const record: FetchLike = async (u) => {
      seen.push(u);
      return new Response(null, { status: 404 });
    };
    await new S3Store({ ...config, endpoint: "https://proj.supabase.co/storage/v1/s3/" }, record).get("a.json");
    await new S3Store({ ...config, endpoint: "https://s3.eu-west-1.amazonaws.com", pathStyle: false, prefix: "" }, record).get("a.json");
    expect(seen).toEqual(["https://proj.supabase.co/storage/v1/s3/notes/cairn/a.json", "https://notes.s3.eu-west-1.amazonaws.com/a.json"]);
    expect(new S3Store(config, record).id).toBe("acct.r2.cloudflarestorage.com/notes/cairn");
  });
});

describe("S3 locations", () => {
  it("only sends keys over https, or plain http to this computer", () => {
    expect(validateS3Location({ ...config, endpoint: "http://files.example.com" })).toMatch(/https/);
    expect(validateS3Location({ ...config, endpoint: "http://localhost:9000" })).toBeNull();
    expect(validateS3Location({ ...config, endpoint: "https://u:p@example.com" })).toMatch(/plain address/);
    expect(validateS3Location({ ...config, bucket: "a/b" })).toMatch(/bucket/);
    expect(validateS3Location({ ...config, prefix: "a/../b" })).toMatch(/folder/);
    expect(() => new S3Store({ ...config, endpoint: "ftp://x" }, new FakeS3().fetch)).toThrow();
  });

  it("fills in the endpoint for the services it knows", () => {
    expect(presetEndpoint("r2", "auto", "abc123")).toBe("https://abc123.r2.cloudflarestorage.com");
    expect(presetEndpoint("b2", "us-west-004", "")).toBe("https://s3.us-west-004.backblazeb2.com");
    expect(presetEndpoint("supabase", "us-east-1", "proj")).toBe("https://proj.supabase.co/storage/v1/s3");
    expect(presetEndpoint("aws", "eu-west-1", "")).toBe("https://s3.eu-west-1.amazonaws.com");
    expect(presetEndpoint("minio", "us-east-1", "")).toBeNull();
  });

  it("reads keys, etags and paging from a ListObjectsV2 reply", () => {
    const page = parseListObjects(
      "<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>a&amp;b.json</Key><ETag>&quot;x1&quot;</ETag><Size>3</Size></Contents><NextContinuationToken>tok+/=</NextContinuationToken></ListBucketResult>",
    );
    expect(page).toEqual({ objects: [{ key: "a&b.json", etag: "x1", size: 3 }], truncated: true, nextToken: "tok+/=" });
  });
});

describe("checking a bucket", () => {
  it("passes when it can list, write and delete, and leaves nothing behind", async () => {
    const store = new MemoryStore();
    expect(await checkS3Store(store, "cairn-check-1.txt")).toBeNull();
    expect(store.files.size).toBe(0);
  });

  it("says in plain words why the keys didn't work", async () => {
    const denied = new MemoryStore();
    denied.put = async () => {
      throw new S3ApiError(403, "AccessDenied", "");
    };
    expect(await checkS3Store(denied, "c.txt")).toMatch(/can't read and write/);
    expect(explainS3Error(new S3ApiError(403, "SignatureDoesNotMatch", ""))).toMatch(/keys weren't accepted/);
    expect(explainS3Error(new TypeError("Network request failed"))).toMatch(/Couldn't reach the endpoint/);
  });

  it("keeps the bucket in the path for every service but Amazon S3", () => {
    const req = { provider: "r2" as const, endpoint: "https://a.r2.cloudflarestorage.com/", region: " auto ", bucket: "notes", prefix: "/cairn/", accessKeyId: " k ", secretAccessKey: "s" };
    expect(s3ConfigFromRequest(req)).toMatchObject({ endpoint: "https://a.r2.cloudflarestorage.com", region: "auto", prefix: "cairn", pathStyle: true, accessKeyId: "k" });
    expect(s3ConfigFromRequest({ ...req, provider: "aws" }).pathStyle).toBe(false);
  });
});
