#!/usr/bin/env node
/**
 * Builds a self-contained static web bundle of A Little Fire ready for GitHub
 * Pages or any static host (HTML + JS + music Web Worker, zero external assets).
 *
 * Usage:
 *   npm run arcade:export-little-fire
 *   npm run arcade:export-little-fire -- ../ddutchie.github.io/little-fire
 *   npm run arcade:export-little-fire -- --out ./dist-little-fire
 *   npm run arcade:export-little-fire -- --relay wss://example.net    (with friends: prototypes/little-fire-relay/)
 */
import * as esbuild from "esbuild";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");

const args = process.argv.slice(2), relayAt = args.indexOf("--relay");
const relay = relayAt < 0 ? "" : args.splice(relayAt, 2)[1];
if (relay && !/^wss?:\/\/[^/]+$/.test(relay)) throw new Error(`--relay wants wss://host, not ${relay}`);

function parseOutDir(argv) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--out" && argv[i + 1]) return resolve(root, argv[i + 1]);
    if (!argv[i].startsWith("-")) return resolve(root, argv[i]);
  }
  const portfolioRepo = resolve(root, "../ddutchie.github.io");
  if (existsSync(portfolioRepo)) return join(portfolioRepo, "little-fire");
  return join(root, "dist-little-fire");
}

const outDir = parseOutDir(args);
mkdirSync(outDir, { recursive: true });

const alias = {
  "@cairn/shared": join(root, "shared"),
  "@app": join(root, "src"),
  "@": join(root, "src"),
};

/** Rewrites the music worker URL inside src/components/arcade/music.ts to the bundled .js filename. */
const rewriteMusicWorkerPlugin = {
  name: "rewrite-music-worker",
  setup(build) {
    build.onLoad({ filter: /src\/components\/arcade\/music\.ts$/ }, (args) => {
      const contents = readFileSync(args.path, "utf8").replace(
        "./music-render.worker.ts",
        "./music-render.worker.js",
      );
      return { contents, loader: "ts" };
    });
  },
};

const common = {
  bundle: true,
  format: "esm",
  minify: true,
  target: ["es2022"],
  alias,
  define: { LITTLE_FIRE_RELAY: JSON.stringify(relay) },
  logLevel: "warning",
};

await Promise.all([
  esbuild.build({
    ...common,
    entryPoints: [join(here, "little-fire-web.ts")],
    outfile: join(outDir, "little-fire.js"),
    plugins: [rewriteMusicWorkerPlugin],
  }),
  esbuild.build({
    ...common,
    entryPoints: [join(root, "src/components/arcade/music-render.worker.ts")],
    outfile: join(outDir, "music-render.worker.js"),
  }),
]);

const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
  <meta name="theme-color" content="#0a0f1e" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="apple-mobile-web-app-title" content="A Little Fire" />
  <link rel="manifest" href="./app.webmanifest" />
  <link rel="apple-touch-icon" href="./icon.png" />
  <title>A Little Fire</title>
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='6' fill='%23121016'/%3E%3Cpath d='M16 5c2.5 4.2 7 7.6 7 13.2a7 7 0 1 1-14 0c0-3.2 1.7-6.2 3.8-8.3.2 2 1.2 3.3 2.3 3.9-.3-3.1.2-6.1.9-8.8Z' fill='%23f59e0b'/%3E%3Cpath d='M16 14.5c1.5 2 3.2 3.8 3.2 6.3a3.2 3.2 0 1 1-6.4 0c0-2.1 1.3-4.1 3.2-6.3Z' fill='%23fef3c7'/%3E%3C/svg%3E" />
  <style>
    :root {
      --sat: env(safe-area-inset-top, 0px);
      --sab: env(safe-area-inset-bottom, 0px);
      --sal: env(safe-area-inset-left, 0px);
      --sar: env(safe-area-inset-right, 0px);
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: #121016;
      color: #f3ede2;
      font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      -webkit-user-select: none;
      user-select: none;
      touch-action: none;
    }
    #stage {
      position: fixed;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      overflow: hidden;
    }
    #game {
      display: block;
      image-rendering: pixelated;
      image-rendering: crisp-edges;
      touch-action: none;
    }
    #controls {
      position: fixed;
      top: calc(10px + var(--sat));
      left: calc(10px + var(--sal));
      z-index: 35;
      display: flex;
      gap: 6px;
      opacity: 0.55;
      transition: opacity 160ms ease;
    }
    #controls[hidden] {
      display: none;
    }
    #controls:hover, #controls:focus-within {
      opacity: 1;
    }
    .pill {
      appearance: none;
      border: 1px solid rgba(243, 237, 226, 0.16);
      background: rgba(18, 16, 22, 0.72);
      color: #f3ede2;
      font: 500 12px/1 ui-sans-serif, system-ui, -apple-system, sans-serif;
      padding: 6px 10px;
      border-radius: 999px;
      cursor: pointer;
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      transition: background 120ms ease, border-color 120ms ease;
    }
    .pill:hover {
      background: rgba(38, 33, 46, 0.88);
      border-color: rgba(245, 158, 11, 0.5);
    }
    .pill:focus-visible {
      outline: 2px solid #f59e0b;
      outline-offset: 2px;
    }
    #pause-overlay {
      position: fixed;
      inset: 0;
      z-index: 30;
      display: flex;
      align-items: center;
      justify-content: center;
      background: rgba(12, 10, 16, 0.72);
      backdrop-filter: blur(6px);
      -webkit-backdrop-filter: blur(6px);
    }
    #pause-overlay[hidden] {
      display: none;
    }
    .pause-card {
      text-align: center;
      padding: 24px 28px;
      border-radius: 14px;
      border: 1px solid rgba(243, 237, 226, 0.14);
      background: rgba(22, 19, 28, 0.92);
      max-width: 320px;
      width: calc(100% - 32px);
    }
    .pause-card h1 {
      margin: 0 0 6px;
      font-size: 20px;
      font-weight: 600;
      letter-spacing: 0.01em;
    }
    .pause-card p {
      margin: 0 0 18px;
      font-size: 12px;
      color: rgba(243, 237, 226, 0.68);
      line-height: 1.45;
    }
    #home-screen {
      margin: auto;
      color: inherit;
      user-select: text;
    }
    #home-screen::backdrop {
      background: rgba(12, 10, 16, 0.72);
    }
    .pause-actions {
      display: flex;
      gap: 10px;
      justify-content: center;
    }
    .pause-actions .pill {
      padding: 9px 16px;
      font-size: 13px;
    }
    .pill-primary {
      background: #d97706;
      border-color: #f59e0b;
      color: #121016;
      font-weight: 600;
    }
    .pill-primary:hover {
      background: #f59e0b;
      border-color: #fbbf24;
    }
    @media (max-width: 520px) {
      .pill { padding: 6px 8px; font-size: 11px; }
    }
    #splash {
      position: fixed;
      inset: 0;
      z-index: 40;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 14px;
      background: radial-gradient(circle at 50% 46%, #241914 0%, #121016 58%);
      color: #f6e7cb;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      pointer-events: none;
      transition: opacity 220ms ease-out;
    }
    #splash.done { opacity: 0; }
    .splash-logo {
      width: min(360px, 72vw);
      height: auto;
      filter: drop-shadow(0 6px 24px rgba(255, 140, 48, 0.28));
      animation: ember-pulse 1.6s ease-in-out infinite alternate;
    }
    @keyframes ember-pulse {
      from { transform: scale(0.985); opacity: 0.92; }
      to { transform: scale(1.015); opacity: 1; }
    }
    @media (prefers-reduced-motion: reduce) {
      #splash { transition: none; }
      .splash-logo { animation: none; }
    }
    /* A strip of its own above the title, so it covers nothing. */
    #home-tip {
      --tip: calc(48px + var(--sat));
      position: fixed;
      inset: 0 0 auto;
      height: var(--tip);
      padding: var(--sat) calc(6px + var(--sar)) 0 calc(14px + var(--sal));
      z-index: 35;
      display: flex;
      align-items: center;
      gap: 10px;
      background: #1c1622;
      font-size: 14px;
      line-height: 1.25;
    }
    #home-tip[hidden] { display: none; }
    #home-tip:not([hidden]) ~ #stage { top: calc(48px + var(--sat)); }
    #home-tip span { flex: 1; }
    #home-tip svg { vertical-align: -3px; }
    #home-tip .pill { font-size: 13px; padding: 8px 13px; }
    #tip-close {
      appearance: none;
      border: 0;
      background: none;
      color: inherit;
      font-size: 20px;
      width: 40px;
      height: 44px;
    }
    .home-steps { text-align: left; font-size: 14px; line-height: 1.5; margin: 0 0 16px; padding-left: 22px; }
    /* From the Home Screen, iOS leaves the status bar's height out of everything but vh. */
    @media (display-mode: standalone), (display-mode: fullscreen) {
      html, body, #stage, #splash, #pause-overlay { height: 100vh; }
    }
    .splash-sub {
      letter-spacing: 0.14em;
      font-size: 11px;
      color: #b8a48c;
    }
  </style>
</head>
<body>
  <div id="splash" aria-hidden="true">
    <img class="splash-logo" src="./steam-logo.png" alt="A Little Fire" />
    <div class="splash-sub">LIGHTING THE HEARTH…</div>
  </div>
  <div id="home-tip" role="note" hidden>
    <span>Want it full screen?</span>
    <button id="tip-how" class="pill pill-primary" type="button">Show me how</button>
    <button id="tip-close" type="button" aria-label="Close">×</button>
  </div>
  <div id="stage">
    <canvas id="game" aria-label="A Little Fire"></canvas>
  </div>

  <div id="controls" role="toolbar" aria-label="Game controls">
    <button id="btn-full" class="pill" type="button" hidden>Fullscreen</button>
  </div>

  <div id="pause-overlay" role="dialog" aria-modal="true" aria-labelledby="pause-title" hidden>
    <div class="pause-card">
      <h1 id="pause-title">Paused</h1>
      <p>Press Space, P, or Escape to resume.<br />Progress is saved automatically in your browser.</p>
      <div class="pause-actions">
        <button id="btn-resume" class="pill pill-primary" type="button">Resume</button>
        <button id="btn-restart" class="pill" type="button">New Run</button>
        <button id="btn-quit" class="pill" type="button" hidden>Quit</button>
      </div>
    </div>
  </div>

  <dialog id="home-screen" class="pause-card" aria-labelledby="home-title">
    <h1 id="home-title">Play full screen</h1>
    <ol class="home-steps">
      <li>Open the menu beside the web address</li>
      <li>Tap <svg width="15" height="18" viewBox="0 0 15 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6.5H2v10h11v-10h-3M7.5 11V1.5M4.8 4 7.5 1.3 10.2 4"/></svg> <b>Share</b></li>
      <li>Tap <b>Add to Home Screen</b>. If you don't see it, tap <b>View More</b> first</li>
      <li>Open the game from its new icon</li>
    </ol>
    <p>It keeps its own saved game there, apart from this page's.</p>
    <form method="dialog" class="pause-actions"><button class="pill pill-primary">Got it</button></form>
  </dialog>

  <script type="module" src="./little-fire.js"></script>
</body>
</html>
`;

writeFileSync(join(outDir, "index.html"), html, "utf8");
copyFileSync(join(root, "prototypes/little-fire-tv/Phone.xcassets/AppIcon.appiconset/icon.png"), join(outDir, "icon.png"));
writeFileSync(join(outDir, "app.webmanifest"), JSON.stringify({
  name: "A Little Fire", short_name: "A Little Fire", start_url: "./", scope: "./", display: "fullscreen",
  background_color: "#0a0f1e", theme_color: "#0a0f1e", icons: [{ src: "./icon.png", sizes: "1024x1024", type: "image/png" }],
}, null, 2));
const logoSrc = join(root, "prototypes/little-fire-steam/artwork/steam-logo.png");
if (existsSync(logoSrc)) copyFileSync(logoSrc, join(outDir, "steam-logo.png"));

const fmtKb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
console.log(`\nExported A Little Fire -> ${outDir}\n`);
for (const file of ["index.html", "little-fire.js", "music-render.worker.js"]) {
  const full = join(outDir, file);
  const raw = statSync(full).size;
  const gz = gzipSync(readFileSync(full)).length;
  console.log(`  ${file.padEnd(24)} ${fmtKb(raw).padStart(9)}  (gzip ${fmtKb(gz)})`);
}
console.log(`\nPreview locally:\n  npx serve ${outDir}\n`);
