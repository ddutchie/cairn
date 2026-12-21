/**
 * Platform configuration locations.
 *
 * Electron main, the standalone MCP runtime and runtime port discovery must
 * agree on where Cairn's data lives, and some of them load without a working
 * `electron` module. This is a leaf: no Electron, no app state.
 */
import * as os from "os";
import * as path from "path";

/** Folder under the userData dir holding embedding model files (all processes). */
export const EMBEDDING_MODELS_DIR_NAME = "embedding-models";

/** The platform's per-user configuration root (parent of the Cairn userData dir). */
export function configBasePath(): string {
  const home = os.homedir();
  if (process.platform === "win32") {
    return process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support");
  }
  return process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
}
