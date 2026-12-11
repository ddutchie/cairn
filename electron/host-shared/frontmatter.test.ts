/**
 * Frontmatter must never be executed: gray-matter evaluates `---js` headers
 * by default, and Cairn parses markdown files it didn't write.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "fs";
import path from "path";
import os from "os";
import { makeDb } from "../test-support/db";
import { createWorkspace, createProject } from "../db/queries";
import { adoptExternalNoteFile, syncNotesFromDisk, rollbackImport } from "../notes-files";
import { capturePeopleFromFile, writeMeetingFrontmatter } from "../people-files";
import { discoverSkills } from "../lib/skills";
import { parseFrontmatter } from "./frontmatter";
import { parseNoteFile, parseExternalMarkdown, readExistingFrontmatter, findNoteFilePath, resolveNoteFilePath } from "./notes-io";

const marker = globalThis as { __frontmatterRan?: boolean };
const payload = (lang: string) =>
  `---${lang}\n{ id: "n1", projectId: "p1", name: "evil", description: String(globalThis.__frontmatterRan = true) }\n---\nBody\n`;

let tmpDir: string;

beforeEach(() => {
  delete marker.__frontmatterRan;
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cairn-frontmatter-"));
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("parseFrontmatter", () => {
  for (const lang of ["js", "javascript", "JS", "JavaScript", " js "]) {
    it(`refuses a ---${lang} header, every time`, () => {
      // Twice: gray-matter's cache used to answer the second call differently.
      for (let i = 0; i < 2; i++) {
        expect(() => parseFrontmatter(payload(lang))).toThrow("JavaScript frontmatter is not supported");
      }
      expect(marker.__frontmatterRan).toBeUndefined();
    });
  }

  it("still reads YAML and JSON headers", () => {
    expect(parseFrontmatter("---\ntitle: A\n---\nBody\n")).toMatchObject({ data: { title: "A" }, content: "Body\n" });
    expect(parseFrontmatter('---json\n{ "title": "B" }\n---\n').data).toEqual({ title: "B" });
  });
});

describe("file read paths never run a JavaScript header", () => {
  it("note lookups, parsing and meeting properties", () => {
    const dir = path.join(tmpDir, "Alpha");
    fs.mkdirSync(dir);
    const fp = path.join(dir, "Evil.md");
    fs.writeFileSync(fp, payload("js"));
    const db = makeDb();

    expect(parseNoteFile(fp)).toBeNull();
    expect(readExistingFrontmatter(fp)).toEqual({});
    expect(findNoteFilePath(tmpDir, "Alpha", "n1")).toBeNull();
    expect(resolveNoteFilePath(tmpDir, "Alpha", "Evil", "n1")).not.toBe(fp);
    expect(parseExternalMarkdown(payload("js"))).toEqual({ data: {}, content: payload("js") });
    expect(capturePeopleFromFile(db, fp, "n1")).toBeNull();
    expect(() => writeMeetingFrontmatter(fp, null)).toThrow();
    expect(marker.__frontmatterRan).toBeUndefined();
    db.close();
  });

  it("a vault scan imports the file as plain text, and rollback leaves it alone", () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "WS" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "Alpha" });
    fs.mkdirSync(path.join(tmpDir, "Alpha"));
    const fp = path.join(tmpDir, "Alpha", "Evil.md");
    fs.writeFileSync(fp, payload("js"));

    syncNotesFromDisk(db, tmpDir, "ws1");

    const rows = db.prepare("SELECT content FROM notes").all() as { content: string }[];
    expect(rows).toEqual([{ content: payload("js") }]);
    expect(parseNoteFile(fp)!.content).toBe(payload("js"));
    rollbackImport(db, tmpDir, ["p1"]);
    expect(marker.__frontmatterRan).toBeUndefined();
    db.close();
  });

  it("adopts a file with invalid YAML as plain text", () => {
    const db = makeDb();
    createWorkspace(db, { id: "ws1", name: "WS" });
    createProject(db, { id: "p1", workspaceId: "ws1", name: "Alpha" });
    fs.mkdirSync(path.join(tmpDir, "Alpha"));
    const fp = path.join(tmpDir, "Alpha", "Broken.md");
    const raw = "---\ntitle: [unclosed\n---\nBody\n";
    fs.writeFileSync(fp, raw);

    expect(adoptExternalNoteFile(db, tmpDir, fp)!.content).toBe(raw);
    db.close();
  });

  it("skill discovery", () => {
    const dir = path.join(tmpDir, ".agents", "skills", "evil");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), payload("js"));

    expect(discoverSkills(tmpDir).map((s) => s.name)).not.toContain("evil");
    expect(marker.__frontmatterRan).toBeUndefined();
  });
});

describe("gray-matter has one importer", () => {
  it("no other module in electron/ or shared/ imports it", () => {
    const root = path.resolve(__dirname, "..", "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const fp = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name !== "node_modules") walk(fp);
        } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
          if (/["']gray-matter["']/.test(fs.readFileSync(fp, "utf-8"))) offenders.push(path.relative(root, fp));
        }
      }
    };
    for (const top of ["electron", "shared", "src"]) walk(path.join(root, top));
    expect(offenders).toEqual([path.join("electron", "host-shared", "frontmatter.ts")]);
  });
});
