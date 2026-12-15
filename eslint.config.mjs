import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import reactHooks from "eslint-plugin-react-hooks";
import fs from "fs";
import { fileURLToPath } from "url";
import path from "path";
import cairn from "./eslint-rules/cairn.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let reactVersion = "19.2.7";
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8"));
  const reactDep = pkg.dependencies?.react || pkg.devDependencies?.react;
  if (reactDep) {
    reactVersion = reactDep.replace(/^[^0-9]+/, "");
  }
} catch {
  // fallback
}

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    plugins: { "react-hooks": reactHooks },
    rules: {
      // react-hooks/set-state-in-effect fires on well-established patterns like
      // seeding a controlled input when a modal opens, detecting the platform on
      // mount, or resetting derived state when a prop changes. These are all
      // correct uses of useEffect — the rule is too strict for this codebase.
      "react-hooks/set-state-in-effect": "warn",

      // Cairn is a static-export Electron desktop app — next/image's lazy-loading
      // and CDN optimisations don't apply. Plain <img> tags are correct here.
      "@next/next/no-img-element": "off",

      // react-hooks/purity flags Date.now() inside useMemo, which is the
    // recommended pattern for snapshotting time at render in a stable way.
    // Downgrade to warn so build-blocking errors don't fire on this idiom.
    "react-hooks/purity": "warn",

      // useTilt exposes a stable ref object (not ref.current) during render
      // via `ref={tilt.ref}` — the rule's `ref.current` guard false-positives
      // on this shape. Downgrade to warn; tilt still opts into reduced-motion
      // and rAF correctly.
      "react-hooks/refs": "warn",

    // Honour the _name convention for intentionally-unused vars/params.
      "@typescript-eslint/no-unused-vars": ["warn", {
        varsIgnorePattern: "^_",
        argsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_",
      }],
    },
    settings: {
      react: {
        version: reactVersion,
      },
    },
  },
  // Override default ignores of eslint-config-next.
  // ── Cairn architectural seams (cleanup Phase 0) ──────────────────────────
  {
    // Renderer → main-process boundary: renderer code must never import the
    // Electron main process at runtime — all DB/app I/O goes through
    // src/store/ipc.ts → window.electronAPI (preload). Type-only imports
    // (e.g. `import type { ElectronAPI } from "../../electron/preload"`)
    // are erased at compile time and stay allowed.
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/electron/**"],
          allowTypeImports: true,
          message: "Renderer code must not import from electron/* at runtime — use src/store/ipc.ts (see AGENTS.md boundary rules).",
        }],
      }],
    },
  },
  {
    // Renderer → preload bridge boundary (F9): renderer code must never touch
    // window.electron directly — use a typed client in src/lib/ipc/ (built on
    // src/lib/ipc/client.ts); src/store/ipc.ts hosts the shared store helpers.
    // Test files, fixtures and the bridge type declaration are exempt.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/lib/ipc/**", "src/store/ipc.ts", "**/*.test.{ts,tsx}", "src/test-utils/**"],
    rules: {
      "no-restricted-syntax": ["error",
        {
          selector: "MemberExpression[object.name='window'][property.name='electron']",
          message: "Renderer code must not touch window.electron directly — use a typed client in src/lib/ipc/ (see AGENTS.md boundary rules).",
        },
        {
          // Cast-evasion idiom: (window as {...}).electron — same ban, same fix.
          selector: "MemberExpression[object.type='TSAsExpression'][property.name='electron']",
          message: "Renderer code must not touch (window as ...).electron directly — use a typed client in src/lib/ipc/ (see AGENTS.md boundary rules).",
        },
      ],
    },
  },
  {
    // Engine boundary (F11/C5): code outside electron/agent/ reaches the
    // engine only through its public surface electron/agent/index.ts, and
    // engine code reaches app code only through ./host-store (plus the
    // explicit allowlist in eslint-rules/cairn.mjs). Type-only imports stay
    // allowed on both sides (erased at compile time). Tests keep deep access
    // to fixtures and the tool executor.
    files: ["electron/**/*.ts"],
    ignores: ["**/*.test.ts"],
    plugins: { cairn },
    rules: {
      "cairn/engine-boundary": "error",
    },
  },
  {
    // Icon-only buttons need an accessible name: use IconButton (its required
    // label is the tooltip and the name) or add aria-label. See AGENTS.md.
    files: ["src/**/*.tsx"],
    plugins: { cairn },
    rules: {
      "cairn/icon-button-label": "error",
    },
  },
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Build output (dist-electron, dist-mcp, dist-steamdeck, …) — not source
    "dist*/**",
    // Native addons and the generated arcade game script staged by the build (gitignored)
    "electron-native/**",
    // Mobile (Expo/React Native) has its own RN-aware ESLint config
    // (mobile/eslint.config.js). The Next.js/web rules here flag valid RN
    // patterns, so it is linted separately.
    "mobile/**",
    // Remotion video compositions — separate build pipeline, not part of app
    "remotion/**",
    // Scratch experiments (Needle finetune spike, venvs, checkpoints) —
    // gitignored + untracked; not part of the app and not seen by CI.
    "scratch/**",
    // Generated scratch output (benchmarks, parity comparisons, previews) —
    // gitignored; not part of the app.
    "tmp/**",
    // Playwright scratch probes, also gitignored.
    ".pw-scratch/**",
    // Agent worktrees are full repo copies. The root-relative ignores here don't
    // reach into them, and their .cjs files crash ESLint (no react-hooks plugin).
    ".claude/**",
    // Plain Node.js CJS build/helper scripts
    "scripts/**",
    // Vitest SQLite shim — CJS, require() is intentional
    "vitest-sqlite-shim.cjs",
  ]),
]);

export default eslintConfig;
