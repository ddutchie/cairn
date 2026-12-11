import { describe, expect, it } from "vitest";
import type { OplogEntry } from "./engine";
import { encodeHlc } from "./hlc";
import { groupOplogFilesByWorkspace, listFolderSources, parseOplogText, workspaceNameFromEntries } from "./folder-scan";

const entry = (deviceId: string, physical: number, workspaceId: string, name: string): OplogEntry => ({
  hlc: encodeHlc({ physical, counter: 0, deviceId }),
  origin: deviceId,
  entity: "workspaces",
  entity_id: workspaceId,
  op: "put",
  payload: { id: workspaceId, name },
});
const ndjson = (entries: OplogEntry[]) => entries.map((e) => JSON.stringify(e)).join("\n") + "\n";
const files = (...names: string[]) => names.map((name) => ({ name, raw: name }));

describe("folder scan", () => {
  it("groups oplogs by workspace, including ids with dashes", () => {
    const grouped = groupOplogFilesByWorkspace(files(
      "oplog-desktop_a-ws-1.ndjson",
      "oplog-mobile_b-ws-1.ndjson",
      "oplog-desktop_a-team-.ndjson",
      "oplog-desktop_old.ndjson", // legacy, no workspace
      "notes.md",
    ));
    expect([...grouped.keys()].sort()).toEqual(["team-", "ws-1"]);
    expect(grouped.get("ws-1")?.map((f) => f.name)).toEqual(["oplog-desktop_a-ws-1.ndjson", "oplog-mobile_b-ws-1.ndjson"]);
  });

  it("leaves out removed workspaces and the caller's own files", () => {
    const grouped = groupOplogFilesByWorkspace(
      files("oplog-desktop_a-ws1.ndjson", "oplog-desktop_a-ws2.ndjson", "removed-ws2.json", "oplog-mobile_me-ws3.ndjson"),
      "mobile_me",
    );
    expect([...grouped.keys()]).toEqual(["ws1"]);
  });

  it("reads the latest workspace name and skips corrupt lines", () => {
    const text = ndjson([entry("d", 1, "ws1", "Old"), entry("d", 2, "ws1", "New"), entry("d", 3, "other", "Other")]) + "{partial";
    const parsed = parseOplogText(text);
    expect(parsed).toHaveLength(3);
    expect(workspaceNameFromEntries(parsed, "ws1")).toBe("New");
    expect(workspaceNameFromEntries(parsed, "missing")).toBeNull();
  });

  it("lists sources sorted by name, reading files only until one names the workspace", async () => {
    const texts: Record<string, string> = {
      "oplog-desktop_a-ws1.ndjson": ndjson([entry("desktop_a", 1, "ws1", "Zebra")]),
      "oplog-mobile_b-ws1.ndjson": ndjson([entry("mobile_b", 1, "ws1", "Ignored")]),
      "oplog-desktop_a-ws2.ndjson": "",
      "oplog-mobile_b-ws2.ndjson": ndjson([entry("mobile_b", 1, "ws2", "Apple")]),
      "oplog-desktop_a-ws3.ndjson": "",
    };
    const read: string[] = [];
    const sources = await listFolderSources(files(...Object.keys(texts)), null, async (f) => {
      read.push(f.name);
      return texts[f.name];
    });
    expect(sources).toEqual([
      { workspaceId: "ws2", name: "Apple" },
      { workspaceId: "ws3", name: null },
      { workspaceId: "ws1", name: "Zebra" },
    ]);
    expect(read).not.toContain("oplog-mobile_b-ws1.ndjson");
  });
});
