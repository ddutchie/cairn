#!/usr/bin/env node
/**
 * Capture a harness page: console output, stats block, screenshot.
 *
 *   node scripts/arcade-play/shot.mjs [url] [out.png] [waitMs]
 *
 * Defaults: http://localhost:4191/?g=gpu-port, /tmp/shot.png, 10000ms.
 * Uses SwiftShader software WebGL2 (no device GPU needed).
 */
import { chromium } from "playwright";

const url = process.argv[2] ?? "http://localhost:4191/?g=gpu-port";
const out = process.argv[3] ?? "/tmp/shot.png";
const wait = Number(process.argv[4] ?? 10000);

const browser = await chromium.launch({
  executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader"],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on("console", (m) => {
  const t = m.text();
  if (!t.includes("GL Driver")) console.log("CONSOLE:", t.slice(0, 400));
});
page.on("pageerror", (e) => console.log("PAGEERROR:", String(e).slice(0, 500)));
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(wait);
const stats = await page.evaluate(() => {
  const el = document.querySelector("pre");
  return el ? el.textContent : "NO STATS";
});
console.log("STATS:");
console.log(stats);
const extra = await page.evaluate(() => JSON.stringify({
  port: typeof window.port !== "undefined" ? "present" : "absent",
}));
console.log("EXTRA:", extra);
await page.screenshot({ path: out });
await browser.close();
