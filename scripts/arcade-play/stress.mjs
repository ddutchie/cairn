#!/usr/bin/env node
// Arcade stress bench: like bench.mjs but runs a game's worst-case scenario
// (see stress.ts). `npm run arcade:stress -- little-fire 233 339`
import * as esbuild from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const args = process.argv.slice(2);
const jit = args.includes("--jit");
const rest = args.filter((a) => a !== "--jit");

const dir = mkdtempSync(join(tmpdir(), "arcade-stress-"));
const out = join(dir, "stress.mjs");
try {
  await esbuild.build({
    entryPoints: [join(here, "stress.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: out,
    alias: { "@cairn/shared": join(root, "shared") },
    logLevel: "warning",
  });
  for (const target of rest.length ? [rest] : [["little-fire"]]) {
    const r = spawnSync(process.execPath, [...(jit ? [] : ["--jitless"]), out, ...target], { stdio: "inherit" });
    if (r.status) process.exitCode = r.status;
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
