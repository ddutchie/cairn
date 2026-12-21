#!/usr/bin/env node
/**
 * Cross-surface duplication audit.
 *
 * Finds identical multi-line blocks across source files using a shingle
 * (sliding-window) hash over normalized significant lines. Comments, imports,
 * blank lines and pure punctuation are ignored so matches reflect real logic.
 *
 * Usage:
 *   node scripts/audit-duplication.mjs
 *   node scripts/audit-duplication.mjs --top 20 --min-window 10
 *   node scripts/audit-duplication.mjs --json > /tmp/clones.json
 *   node scripts/audit-duplication.mjs --areas electron,shared --include-tests
 *
 * Options:
 *   --areas a,b,...   Surfaces to scan (default: electron,src,shared,mobile/src)
 *   --min-window N    Significant lines per shingle (default 8)
 *   --min-windows N   Minimum matching shingles before a pair is reported (default 4)
 *   --max-copies N    Ignore windows found in more than N places (default 12)
 *   --top N           Maximum pairs to print (default 30)
 *   --include-tests   Include *.test.ts / *.test.tsx
 *   --json            Machine-readable output
 *   --check           Exit 1 when any qualifying pair exists, independent of
 *                     --top (for CI gates)
 *
 * The window count is a proxy for duplicated block size: N matching shingles
 * span roughly N + min-window - 1 lines. A pair can also include a few
 * unrelated one-off matches; regions are merged and printed so they can be
 * inspected in context.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

// Always the repo root, whatever directory the command runs from: a gate that
// silently scans nothing would be worse than no gate.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRS = new Set([
  "node_modules", "dist", "dist-electron", "dist-mcp", ".next", "generated",
  "webview-assets", "ios", "android", "vendor", "build", "out", "coverage", ".git",
]);
const EXTENSIONS = new Set([".ts", ".tsx"]);

function parseArgs(argv) {
  const opts = {
    areas: ["electron", "src", "shared", "mobile/src"],
    minWindow: 8,
    minWindows: 4,
    maxCopies: 12,
    top: 30,
    includeTests: false,
    json: false,
    check: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      const value = argv[++i];
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    // A typo'd numeric option must not silently turn the audit into a no-op.
    const positive = (flag, raw) => {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) throw new Error(`${flag} needs a positive number, got "${raw}"`);
      return n;
    };
    const nonNegative = (flag, raw) => {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) throw new Error(`${flag} needs a non-negative number, got "${raw}"`);
      return n;
    };
    switch (arg) {
      case "--areas": opts.areas = next().split(",").map((s) => s.trim()).filter(Boolean); break;
      case "--min-window": opts.minWindow = positive(arg, next()); break;
      case "--min-windows": opts.minWindows = positive(arg, next()); break;
      case "--max-copies": opts.maxCopies = positive(arg, next()); break;
      case "--top": opts.top = nonNegative(arg, next()); break;
      case "--include-tests": opts.includeTests = true; break;
      case "--json": opts.json = true; break;
      case "--check": opts.check = true; break;
      case "--help": case "-h":
        console.log(fs.readFileSync(new URL(import.meta.url), "utf8").split("*/")[0].replace(/^#!.*\n/, ""));
        process.exit(0);
      default: throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function walk(dir, out) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(full, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      if (!EXTENSIONS.has(ext)) continue;
      out.push(full);
    }
  }
  return out;
}

function isTestFile(file) {
  return /\.test\.tsx?$/.test(file);
}

/** Lines worth comparing: drop comments, imports, blanks and punctuation-only lines. */
function significantLines(source) {
  const out = [];
  source.split("\n").forEach((raw, idx) => {
    const line = raw.trim().replace(/\s+/g, " ");
    if (!line) return;
    if (line.startsWith("//") || line.startsWith("*") || line.startsWith("/*")) return;
    if (line.startsWith("import ")) return;
    if (/^[{}()[\],;]+$/.test(line)) return;
    out.push({ line: idx + 1, text: line });
  });
  return out;
}

function hash(text) {
  return crypto.createHash("sha1").update(text).digest("hex");
}

function collectWindows(files, minWindow) {
  const windows = new Map();
  const lineCounts = new Map();
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const rel = path.relative(ROOT, file);
    lineCounts.set(rel, source.split("\n").length);
    const significant = significantLines(source);
    for (let i = 0; i + minWindow <= significant.length; i++) {
      const key = hash(significant.slice(i, i + minWindow).map((l) => l.text).join("\n"));
      if (!windows.has(key)) windows.set(key, []);
      windows.get(key).push({ file: rel, line: significant[i].line });
    }
  }
  return { windows, lineCounts };
}

/** Merge overlapping shingle hits per file pair into regions, clamped to EOF. */
function mergeRegions(hits, minWindow, fileA, fileB, lineCounts) {
  const clamp = (file, end) => Math.max(1, Math.min(end, lineCounts.get(file) ?? end));
  const sorted = [...hits].sort((a, b) => a.lineA - b.lineA || a.lineB - b.lineB);
  const regions = [];
  for (const hit of sorted) {
    const last = regions[regions.length - 1];
    if (last && hit.lineA <= last.lineA + last.windows + 1 && hit.lineB <= last.lineB + last.windows + 1) {
      last.windows += 1;
      last.lineAStart = Math.min(last.lineAStart, hit.lineA);
      last.lineBStart = Math.min(last.lineBStart, hit.lineB);
    } else {
      regions.push({ lineAStart: hit.lineA, lineBStart: hit.lineB, lineA: hit.lineA, lineB: hit.lineB, windows: 1 });
    }
  }
  return regions.map((r) => ({
    a: `${r.lineAStart}-${clamp(fileA, r.lineAStart + r.windows + minWindow - 2)}`,
    b: `${r.lineBStart}-${clamp(fileB, r.lineBStart + r.windows + minWindow - 2)}`,
    windows: r.windows,
    lines: r.windows + minWindow - 1,
  })).sort((x, y) => y.windows - x.windows);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.areas.length === 0) throw new Error("--areas: no areas given");
  const files = [];
  for (const area of opts.areas) {
    const dir = path.join(ROOT, area);
    if (!fs.existsSync(dir)) throw new Error(`--areas: ${area} not found under ${ROOT}`);
    files.push(...walk(dir, []));
  }
  // Overlapping areas (or a file reached twice) must not double every window.
  const scanned = [...new Set(files)].filter((file) => opts.includeTests || !isTestFile(file));
  if (scanned.length === 0) throw new Error("no source files found to scan");

  const { windows, lineCounts } = collectWindows(scanned, opts.minWindow);
  const pairs = new Map();
  for (const occurrences of windows.values()) {
    if (occurrences.length < 2 || occurrences.length > opts.maxCopies) continue;
    const byFile = new Map();
    for (const occ of occurrences) {
      if (!byFile.has(occ.file)) byFile.set(occ.file, []);
      byFile.get(occ.file).push(occ);
    }
    const names = [...byFile.keys()].sort();
    for (let x = 0; x < names.length; x++) {
      for (let y = x + 1; y < names.length; y++) {
        // Pair the k-th occurrence in each file, not the cartesian product:
        // a block repeated twice in both files is two hits, not four.
        const a = byFile.get(names[x]).sort((p, q) => p.line - q.line);
        const b = byFile.get(names[y]).sort((p, q) => p.line - q.line);
        const key = `${names[x]} || ${names[y]}`;
        if (!pairs.has(key)) pairs.set(key, { a: names[x], b: names[y], hits: [] });
        for (let k = 0; k < Math.min(a.length, b.length); k++) {
          pairs.get(key).hits.push({ lineA: a[k].line, lineB: b[k].line });
        }
      }
    }
  }

  const filtered = [...pairs.values()]
    .map((pair) => ({
      a: pair.a, b: pair.b, windows: pair.hits.length,
      regions: mergeRegions(pair.hits, opts.minWindow, pair.a, pair.b, lineCounts),
    }))
    .filter((pair) => pair.windows >= opts.minWindows)
    .sort((x, y) => y.windows - x.windows);
  const results = filtered.slice(0, opts.top);

  if (opts.json) {
    console.log(JSON.stringify({ files: scanned.length, minWindow: opts.minWindow, results }, null, 2));
  } else {
    console.log(`${scanned.length} files scanned, window=${opts.minWindow}, showing ${results.length} pair(s)\n`);
    for (const pair of results) {
      console.log(`${String(pair.windows).padStart(4)} windows  ${pair.a}  ~  ${pair.b}`);
      for (const region of pair.regions.slice(0, 3)) {
        console.log(`             ${pair.a}:${region.a}  <->  ${pair.b}:${region.b}   (${region.lines} lines)`);
      }
    }
  }

  // Gate on the unsliced list: --top is a printing option, not a filter.
  if (opts.check && filtered.length > 0) process.exit(1);
}

main();
