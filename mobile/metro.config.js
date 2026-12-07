// Metro config for the Cairn mobile app.
//
// The shared "one brain" sync engine lives at <repo>/shared, a sibling of this
// mobile/ folder and OUTSIDE the Expo project root. Metro/`expo export` only
// serve files under the project root, so we consume shared as a normal package:
// scripts/link-shared.js symlinks <repo>/shared into node_modules/@cairn/shared
// (via the postinstall hook). Metro follows that symlink with the settings below.

const { getDefaultConfig } = require("expo/metro-config");
const path = require("path");
const { getBundleModeMetroConfig } = require("react-native-worklets/bundleMode");

const projectRoot = __dirname;
const repoRoot = path.resolve(projectRoot, "..");

// Ensure the @cairn/shared symlink exists before every bundle. `npm install`
// self-heals it via the postinstall hook, but `npx expo install <pkg>` (and
// other install paths) can prune it WITHOUT running postinstall, leaving a
// broken build ("Unable to resolve module @cairn/shared/..."). Metro config is
// evaluated on every start/bundle regardless of how the build was launched, so
// linking here guarantees it's present.
require("./scripts/link-shared");

// Rebuild the arcade WebView bundle (src/webview-assets/gpu-arcade-assets.ts)
// from shared/arcade for the same reason: the `preios` / `prestart` npm hooks
// only run for `npm run ios` / `npm start`, so `npx expo run:ios`, Xcode and EAS
// builds shipped whatever copy was checked in, and the game on the phone went
// stale. It runs in its own process so a failure warns instead of ending Metro,
// and `--if-available` keeps the checked-in copy where esbuild isn't installed.
// (Under `expo start`, edits to shared/arcade still need a Metro restart.)
try {
  require("child_process").execFileSync(process.execPath, [path.join(__dirname, "scripts", "gen-gpu-arcade.js"), "--if-available"], {
    stdio: "inherit",
  });
} catch (e) {
  console.warn(`[metro] gen-gpu-arcade failed, using the checked-in arcade bundle: ${e.message}`);
}

// A Little Fire's baked music for the iOS host (see the script); music is simply off when it fails.
try {
  require("child_process").execFileSync(process.execPath, [path.join(__dirname, "scripts", "gen-arcade-music.js")], { stdio: "inherit" });
} catch (e) {
  console.warn(`[metro] gen-arcade-music failed, music off: ${e.message}`);
}

const config = getDefaultConfig(projectRoot);

// Watch the repo root so edits to ../shared hot-reload the app.
config.watchFolders = [repoRoot];

// Resolve node_modules from the mobile project first, then the repo root.
config.resolver.nodeModulesPaths = [
  path.resolve(projectRoot, "node_modules"),
  path.resolve(repoRoot, "node_modules"),
];

// Bundle Mode writes worklet modules to .worklets/ on the fly; watch it so Metro indexes them.
config.watchFolders.push(path.resolve(projectRoot, "node_modules/react-native-worklets/.worklets"));

module.exports = getBundleModeMetroConfig(config);
