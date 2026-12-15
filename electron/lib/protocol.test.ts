import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";

const handlers = vi.hoisted(() => new Map<string, (request: Request) => Response>());
vi.mock("electron", () => ({
  app: { isPackaged: false },
  net: {},
  session: {
    defaultSession: {
      protocol: { handle: (scheme: string, fn: (request: Request) => Response) => handlers.set(scheme, fn) },
    },
  },
}));

import { registerAssetProtocol, setAssetWorkspacePath } from "./protocol";

describe("asset:// protocol", () => {
  let workspace: string;

  beforeEach(() => {
    // realpath: on macOS the temp dir is a symlink, and the handler serves only real paths inside the workspace.
    workspace = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cairn-asset-")));
    fs.mkdirSync(path.join(workspace, "attachments"));
    setAssetWorkspacePath(workspace);
    registerAssetProtocol();
  });
  afterEach(() => fs.rmSync(workspace, { recursive: true, force: true }));

  const get = (url: string) => handlers.get("asset")!({ url } as Request);

  it("serves a file whose name has capitals, although the URL arrives in lowercase", async () => {
    fs.writeFileSync(path.join(workspace, "attachments", "Screenshot_Board.png"), "pixels");
    const response = get("asset://screenshot_board.png/");
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("pixels");
  });

  it("prefers the file with the exact name", async () => {
    for (const [dir, name] of [["a", "Photo.png"], ["z", "photo.png"]]) {
      fs.mkdirSync(path.join(workspace, dir));
      fs.writeFileSync(path.join(workspace, dir, name), dir);
    }
    expect(await get("asset://photo.png/").text()).toBe("z");
  });

  it("prefers the exact name even when a case-insensitive match is found first", async () => {
    for (const [dir, name] of [["a", "Photo.png"], ["z", "photo.png"]]) {
      fs.mkdirSync(path.join(workspace, dir), { recursive: true });
      fs.writeFileSync(path.join(workspace, dir, name), dir);
    }
    expect(await get("asset://photo.png/").text()).toBe("z");
  });

  it("answers 404 for a file that is not in the workspace", () => {
    expect(get("asset://missing.png/").status).toBe(404);
  });
});
