/** A card's owner link and the assignee text shown for it stay in step. */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import type Database from "better-sqlite3";
import { makeDb, seedProject, seedWorkspace } from "../test-support/db";
import { createCard, createColumn, updateCard } from "./board-queries";
import { dropOwnerOnReassign } from "../../shared/people/queries";
import { createPerson, deletePerson, mergePeople, setCardOwner, updatePerson } from "./people-queries";

let db: Database.Database;

beforeEach(() => {
  db = makeDb();
  seedWorkspace(db);
  seedProject(db);
  createColumn(db, { id: "col1", projectId: "proj1", workspaceId: "ws1", name: "Backlog", type: "backlog", order: 0 });
});
afterEach(() => db.close());

const person = (name: string) => createPerson(db, { workspaceId: "ws1", name });
const card = (extra: Partial<Parameters<typeof createCard>[1]> = {}) =>
  createCard(db, { id: "c1", columnId: "col1", projectId: "proj1", workspaceId: "ws1", title: "Card", ...extra });
const read = (id = "c1") =>
  db.prepare("SELECT assignee, owner_person_id AS owner FROM task_cards WHERE id = ?").get(id) as { assignee: string | null; owner: string | null };

describe("card create and update", () => {
  it("stores the owner and returns it", () => {
    const ana = person("Ana");
    expect(card({ assignee: "Ana", ownerPersonId: ana.id }).ownerPersonId).toBe(ana.id);
  });

  it("sets, keeps and clears the owner", () => {
    const ana = person("Ana");
    card();
    expect(updateCard(db, "c1", { assignee: "Ana", ownerPersonId: ana.id }).ownerPersonId).toBe(ana.id);
    expect(updateCard(db, "c1", { title: "Renamed" }).ownerPersonId).toBe(ana.id);
    expect(updateCard(db, "c1", { assignee: "Bo", ownerPersonId: null }).ownerPersonId).toBeUndefined();
  });

  it("trims the assignee, so a rename still finds it", () => {
    const ana = person("Ana");
    card({ assignee: " Ana ", ownerPersonId: ana.id });
    updateCard(db, "c1", { assignee: " Ana " });
    updatePerson(db, ana.id, { name: "Ana Ruiz" });
    expect(read().assignee).toBe("Ana Ruiz");
  });

  it("drops an owner who is gone, as an undo can replay", () => {
    const ana = person("Ana");
    deletePerson(db, ana.id);
    expect(card({ ownerPersonId: ana.id }).ownerPersonId).toBeUndefined();
    expect(updateCard(db, "c1", { ownerPersonId: ana.id }).ownerPersonId).toBeUndefined();
  });
});

describe("assignee text follows the owner", () => {
  it("writes the owner's name, and removes it on clear but not other text", () => {
    const ana = person("Ana");
    card();
    setCardOwner(db, "c1", ana.id);
    expect(read()).toEqual({ assignee: "Ana", owner: ana.id });
    setCardOwner(db, "c1", null);
    expect(read()).toEqual({ assignee: null, owner: null });

    setCardOwner(db, "c1", ana.id);
    updateCard(db, "c1", { assignee: "Claude Code" });
    setCardOwner(db, "c1", null);
    expect(read()).toEqual({ assignee: "Claude Code", owner: null });
  });

  it("follows a rename, leaving other text alone", () => {
    const ana = person("Ana");
    card({ assignee: "Ana", ownerPersonId: ana.id });
    card({ id: "c2", assignee: "Claude Code", ownerPersonId: ana.id });
    card({ id: "c3", assignee: "Ana" });
    updatePerson(db, ana.id, { name: "Ana Ruiz" });
    expect(read().assignee).toBe("Ana Ruiz");
    expect(read("c2").assignee).toBe("Claude Code");
    expect(read("c3").assignee).toBe("Ana");
  });

  it("takes the kept person's name on a merge", () => {
    const keep = person("Ana Ruiz");
    const drop = person("Ana R");
    card({ assignee: "Ana R", ownerPersonId: drop.id });
    mergePeople(db, keep.id, drop.id);
    expect(read()).toEqual({ assignee: "Ana Ruiz", owner: keep.id });
  });
});

describe("reassigning by text alone", () => {
  it("drops the owner only when the new text is someone else", () => {
    const ana = person("Ana");
    card({ assignee: "Claude Code", ownerPersonId: ana.id });
    dropOwnerOnReassign(db, "c1", "Claude Code");
    dropOwnerOnReassign(db, "c1", "Ana");
    expect(read().owner).toBe(ana.id);
    dropOwnerOnReassign(db, "c1", "Bo");
    expect(read().owner).toBeNull();

    card({ id: "c2", assignee: "Ana", ownerPersonId: ana.id });
    dropOwnerOnReassign(db, "c2", null);
    expect(read("c2").owner).toBeNull();
  });

  it("leaves updated_at alone on a rename", () => {
    const ana = person("Ana");
    card({ assignee: "Ana", ownerPersonId: ana.id });
    db.prepare("UPDATE task_cards SET updated_at = '2020-01-01' WHERE id = 'c1'").run();
    updatePerson(db, ana.id, { name: "Ana Ruiz" });
    expect(db.prepare("SELECT updated_at AS u, assignee AS a FROM task_cards WHERE id = 'c1'").get()).toEqual({ u: "2020-01-01", a: "Ana Ruiz" });
  });
});
