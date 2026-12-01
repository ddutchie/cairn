#!/usr/bin/env node
/**
 * Bundle an arcade script into a fresh temp directory and run it, so two runs
 * (or two checkouts) never share an output file.
 *
 *   node scripts/arcade-play/run-ts.mjs [--node-flag …] <entry.ts> [args…]
 *
 * Flags before the entry go to Node (e.g. `--jitless`); the rest go to the script.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const argv = process.argv.slice(2);
const at = argv.findIndex((a) => !a.startsWith("-"));
if (at < 0) {
  console.error("usage: run-ts.mjs [node flags] <entry.ts> [args]");
  process.exit(2);
}
const nodeFlags = argv.slice(0, at);
const entry = argv[at];
const args = argv.slice(at + 1);

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const dir = mkdtempSync(join(tmpdir(), "cairn-arcade-"));
const outfile = join(dir, "run.mjs");
let status = 1;
try {
  await build({
    entryPoints: [resolve(root, entry)],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    alias: { "@cairn/shared": join(root, "shared") },
    logLevel: "error",
  });
  status = spawnSync(process.execPath, [...nodeFlags, outfile, ...args], { stdio: "inherit" }).status ?? 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(status);
