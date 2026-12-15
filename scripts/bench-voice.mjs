#!/usr/bin/env node
/**
 * Bundles scripts/bench/voice-bench.ts with esbuild and runs it under Node.
 * The ONNX models are the ones Cairn downloaded into its voice folder.
 *
 *   npm run bench:voice                 # full matrix: CPU threads × spinning, plus GPU providers
 *   npm run bench:voice -- --quick      # a minute or so
 *   npm run bench:voice -- --download   # also fetch Kokoro fp16 + fp32 to compare with q8
 *   npm run bench:voice -- --help
 *
 * Reports land in tmp/voice-bench/<host>-<time>.md (+ .json).
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outfile = path.join(
  root,
  "tmp",
  "voice-bench",
  "build",
  "voice-bench.cjs",
);

await build({
  entryPoints: [path.join(root, "scripts", "bench", "voice-bench.ts")],
  outfile,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: [
    "onnxruntime-node",
    "@huggingface/transformers",
    "onnxruntime-node/package.json",
    "@huggingface/transformers/package.json",
  ],
  logLevel: "warning",
});

const r = spawnSync(process.execPath, [outfile, ...process.argv.slice(2)], {
  stdio: "inherit",
  cwd: root,
  env: { ...process.env, NODE_PATH: path.join(root, "node_modules") },
});
process.exit(r.status ?? 1);
