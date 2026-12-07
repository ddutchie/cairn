#!/usr/bin/env node
// Interactive Audio Studio for A Little Fire: audition Nordic music tracks,
// individual instruments, stereo soundscapes, stingers, and SFX in a browser.
// Rebuilds studio.ts on edit via esbuild.
import * as esbuild from "esbuild";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const port = Number(process.env.PORT ?? process.argv[2] ?? 4180);

const ctx = await esbuild.context({
  entryPoints: [join(here, "studio.ts")],
  bundle: true,
  format: "iife",
  outdir: here,
  write: false,
  sourcemap: "inline",
  alias: { "@cairn/shared": join(root, "shared") },
  logLevel: "warning",
});
await ctx.watch();
const { port: bound } = await ctx.serve({ servedir: here, host: "127.0.0.1", port });
console.log(`A Little Fire — Audio Studio: http://127.0.0.1:${bound}/ (rebuilds on edit)`);
