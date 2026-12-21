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
 *   --top N           Maximum pairs to print (default 30)
 *   --include-tests   Include *.test.ts / *.test.tsx
 *   --json            Machine-readable output
 *   --check           Exit 1 when any reported pair exists (for CI gates)
 *
 * The window count is a proxy for duplicated block size: N matching shingles
 * span roughly N + min-window - 1 lines. A pair can also include a few
 * unrelated one-off matches; regions are merged and printed so they can be
 * inspected in context.
 */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = process.cwd();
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
    switch (arg) {
      case "--areas": opts.areas = next().split(",").map((s) => s.trim()).filter(Boolean); break;
      case "--min-window": opts.minWindow = Number(next()); break;
      case "--min-windows": opts.minWindows = Number(next()); break;
      case "--top": opts.top = Number(next()); break;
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
  for (const file of files) {
    const source = fs.readFileSync(file, "utf8");
    const significant = significantLines(source);
    for (let i = 0; i + minWindow <= significant.length; i++) {
      const key = hash(significant.slice(i, i + minWindow).map((l) => l.text).join("\n"));
      if (!windows.has(key)) windows.set(key, []);
      windows.get(key).push({ file: path.relative(ROOT, file), line: significant[i].line });
    }
  }
  return windows;
}

/** Merge overlapping shingle hits per file pair into regions. */
function mergeRegions(hits, minWindow) {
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
    a: `${r.lineAStart}-${r.lineAStart + r.windows + minWindow - 2}`,
    b: `${r.lineBStart}-${r.lineBStart + r.windows + minWindow - 2}`,
    windows: r.windows,
    lines: r.windows + minWindow - 1,
  })).sort((x, y) => y.windows - x.windows);
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const files = opts.areas.flatMap((area) => walk(path.join(ROOT, area), []))
    .filter((file) => opts.includeTests || !isTestFile(file));

  const windows = collectWindows(files, opts.minWindow);
  const pairs = new Map();
  for (const occurrences of windows.values()) {
    if (occurrences.length < 2 || occurrences.length > 4) continue;
    for (let i = 0; i < occurrences.length; i++) {
      for (let j = i + 1; j < occurrences.length; j++) {
        const x = occurrences[i];
        const y = occurrences[j];
        if (x.file === y.file) continue;
        const [a, b] = x.file < y.file ? [x, y] : [y, x];
        const key = `${a.file} || ${b.file}`;
        if (!pairs.has(key)) pairs.set(key, { a: a.file, b: b.file, hits: [] });
        pairs.get(key).hits.push({ lineA: a.line, lineB: b.line });
      }
    }
  }

  const results = [...pairs.values()]
    .map((pair) => ({ a: pair.a, b: pair.b, windows: pair.hits.length, regions: mergeRegions(pair.hits, opts.minWindow) }))
    .filter((pair) => pair.windows >= opts.minWindows)
    .sort((x, y) => y.windows - x.windows)
    .slice(0, opts.top);

  if (opts.json) {
    console.log(JSON.stringify({ files: files.length, minWindow: opts.minWindow, results }, null, 2));
  } else {
    console.log(`${files.length} files scanned, window=${opts.minWindow}, showing ${results.length} pair(s)\n`);
    for (const pair of results) {
      console.log(`${String(pair.windows).padStart(4)} windows  ${pair.a}  ~  ${pair.b}`);
      for (const region of pair.regions.slice(0, 3)) {
        console.log(`             ${pair.a}:${region.a}  <->  ${pair.b}:${region.b}   (${region.lines} lines)`);
      }
    }
  }

  if (opts.check && results.length > 0) process.exit(1);
}

main();
