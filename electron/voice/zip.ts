/**
 * Just enough of a zip reader to pull named files out of a Python wheel, or
 * unpack a model archive.
 * Reads the central directory, supports stored and deflated entries, and
 * refuses anything else (encrypted, zip64, other methods).
 */
import * as fs from "fs";
import * as path from "path";
import * as zlib from "zlib";

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

interface Entry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
  flags: number;
}

function findEndOfCentralDirectory(buf: Buffer): number {
  const min = Math.max(0, buf.length - 0xffff - 22);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  throw new Error("Not a zip file");
}

function entries(buf: Buffer): Entry[] {
  const eocd = findEndOfCentralDirectory(buf);
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  if (p === 0xffffffff) throw new Error("Zip64 archives aren't supported");
  const out: Entry[] = [];
  for (let i = 0; i < count; i += 1) {
    if (buf.readUInt32LE(p) !== CENTRAL_SIG) throw new Error("Corrupt zip central directory");
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    out.push({ name, method, compressedSize, size, localOffset, flags });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** The contents of `name` in the zip, or null when it isn't there. */
export function readZipEntry(buf: Buffer, name: string): Buffer | null {
  const entry = entries(buf).find((e) => e.name === name);
  return entry ? entryData(buf, entry) : null;
}

/**
 * Write every file in the zip under `dest`, dropping the archive's one top
 * folder (`model/a/b` becomes `dest/a/b`). Refuses names that would land
 * outside `dest`.
 */
export function extractZip(buf: Buffer, dest: string, { stripTopFolder = false } = {}): void {
  const root = path.resolve(dest);
  for (const entry of entries(buf)) {
    if (entry.name.endsWith("/")) continue;
    const parts = entry.name.split("/").filter(Boolean);
    const rel = stripTopFolder ? parts.slice(1) : parts;
    if (rel.length === 0) continue;
    if (rel.some((p) => p === ".." || p.includes("\\")) || path.isAbsolute(entry.name)) {
      throw new Error(`Unsafe path in zip: ${entry.name}`);
    }
    const target = path.resolve(root, ...rel);
    if (!target.startsWith(root + path.sep)) throw new Error(`Unsafe path in zip: ${entry.name}`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entryData(buf, entry));
  }
}

function entryData(buf: Buffer, entry: Entry): Buffer {
  const name = entry.name;
  if (entry.flags & 0x1) throw new Error(`${name} is encrypted`);
  const p = entry.localOffset;
  if (buf.readUInt32LE(p) !== LOCAL_SIG) throw new Error("Corrupt zip local header");
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const data = buf.subarray(start, start + entry.compressedSize);
  let out: Buffer;
  if (entry.method === 0) out = Buffer.from(data);
  else if (entry.method === 8) out = zlib.inflateRawSync(data);
  else throw new Error(`Unsupported zip method ${entry.method} for ${name}`);
  if (out.length !== entry.size) throw new Error(`Size mismatch for ${name}`);
  return out;
}
