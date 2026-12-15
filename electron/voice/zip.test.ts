import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterAll, describe, expect, it } from "vitest";
import { extractZip, readZipEntry } from "./zip";

/** A zip of stored (uncompressed) entries, enough to exercise the reader. */
function makeZip(files: Record<string, string>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, "utf8");
    const data = Buffer.from(text, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-zip-"));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("zip", () => {
  it("reads one entry", () => {
    expect(readZipEntry(makeZip({ "a/b.txt": "hi" }), "a/b.txt")?.toString()).toBe("hi");
  });

  it("unpacks everything, dropping the top folder", () => {
    const dest = path.join(tmp, "model");
    extractZip(makeZip({ "phonon-31m-en/": "", "phonon-31m-en/bundle.json": "{}", "phonon-31m-en/voices/Zoey.bin": "z" }), dest, {
      stripTopFolder: true,
    });
    expect(fs.readFileSync(path.join(dest, "bundle.json"), "utf8")).toBe("{}");
    expect(fs.readFileSync(path.join(dest, "voices", "Zoey.bin"), "utf8")).toBe("z");
  });

  it("refuses names that climb out of the folder", () => {
    expect(() => extractZip(makeZip({ "top/../../evil.txt": "x" }), path.join(tmp, "safe"), { stripTopFolder: true })).toThrow(/Unsafe/);
    expect(fs.existsSync(path.join(tmp, "evil.txt"))).toBe(false);
  });
});
