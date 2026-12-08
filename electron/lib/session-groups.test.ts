import { describe, expect, it } from "vitest";
import BetterSqlite3 from "better-sqlite3";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applySchema } from "../db/schema";
import { renameSessionGroup } from "../db/session-group-queries";
import { openSession, type EmbedFn } from "../agent/index";
import { normalize } from "../../shared/embeddings/vector";
import { centerVectors, clusterVectors, cut, dendrogram, nameGroups, sessionVector } from "./session-cluster";
import { groupSessions, renameGroup } from "./session-groups";

/** Topic vectors: a shared component (every conversation looks alike) plus a topic axis and noise. */
function topicVec(topic: number, seed: number, dim = 32): Float32Array {
  const v = new Float32Array(dim);
  let s = seed * 9973 + topic * 7919;
  const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 - 0.5; };
  for (let i = 0; i < dim; i++) v[i] = 2 + rnd() * 0.3; // shared part dominates raw similarity
  v[(topic * 3) % dim] += 1.2;
  v[(topic * 3 + 1) % dim] += 1.2;
  return normalize(v);
}

describe("session clustering", () => {
  it("averages exchanges into a unit vector, weighting later ones more", () => {
    const v = sessionVector([{ idx: 2, vector: [0, 1] }, { idx: 0, vector: [1, 0] }])!;
    expect(Math.hypot(v[0], v[1])).toBeCloseTo(1);
    expect(v[1]).toBeGreaterThan(v[0]);
    expect(sessionVector([])).toBeUndefined();
  });

  it("builds an average-linkage dendrogram whose cut matches the topics", () => {
    const vecs = centerVectors([0, 0, 0, 1, 1, 1, 2, 2, 2].map((t, i) => topicVec(t, i)));
    const merges = dendrogram(vecs);
    expect(merges).toHaveLength(8);
    const { groups } = clusterVectors(vecs);
    const sets = groups.map((g) => g.map((i) => Math.floor(i / 3)));
    expect(groups).toHaveLength(3);
    for (const s of sets) expect(new Set(s).size).toBe(1);
    // Cutting below every merge joins everything.
    expect(new Set(cut(9, merges, -2)).size).toBe(1);
  });

  it("names groups from the words their members share", () => {
    const names = nameGroups(
      [
        { titles: ["Fix login token refresh", "Login token expiry bug", "Token refresh on login"], centralTitle: "Fix login token refresh" },
        { titles: ["Quarterly roadmap review", "Roadmap draft for Q3", "Review roadmap priorities"], centralTitle: "Quarterly roadmap review" },
      ],
      ["Fix login token refresh", "Login token expiry bug", "Token refresh on login", "Quarterly roadmap review", "Roadmap draft for Q3", "Review roadmap priorities"],
    );
    expect(names[0].toLowerCase()).toMatch(/login|token/);
    expect(names[1].toLowerCase()).toMatch(/roadmap/);
    expect(new Set(names).size).toBe(2);
  });

  it("does not hand out a name another group already holds", () => {
    const [name] = nameGroups([{ titles: ["Roadmap review", "Roadmap draft"], centralTitle: "Roadmap review" }], ["Roadmap review", "Roadmap draft"], ["Roadmap, draft"]);
    expect(name.toLowerCase()).not.toBe("roadmap, draft");
  });
});

describe("groupSessions", () => {
  async function setup() {
    const root = await mkdtemp(path.join(os.tmpdir(), "grp-"));
    const db = new BetterSqlite3(":memory:");
    applySchema(db);
    // Each session's text is its topic word; the fake model maps it to that topic's vector.
    const topics = ["export", "garden", "roadmap"];
    const embed: EmbedFn = async (texts) => texts.map((t) => {
      const topic = topics.findIndex((w) => t.includes(w));
      const seed = Number(/#(\d+)/.exec(t)?.[1] ?? 0);
      return Array.from(topicVec(topic, seed));
    });
    const d = { db, root, workspaceId: "ws", model: "m", embed };
    const sessions: Array<{ id: string; title: string }> = [];
    const add = async (id: string, topic: string, n: number) => {
      const { writer } = await openSession(root, { id, cwd: "/w" });
      await writer.append({ type: "user/message", content: `${topic} question #${n}` });
      await writer.append({ type: "assistant/message", message: { role: "assistant", content: [{ type: "text", text: `${topic} answer` }] } as never });
      sessions.unshift({ id, title: `${topic} chat ${n}` });
    };
    return { root, db, d, sessions, add };
  }

  it("groups, keeps groups stable for newcomers, and keeps a user's name across a regroup", async () => {
    const { root, db, d, sessions, add } = await setup();
    try {
      let n = 0;
      for (const t of ["export", "garden", "roadmap"]) for (let i = 0; i < 3; i++) await add(`chat-${t}-${i}`, t, n++);
      const first = await groupSessions(d, { workspaceId: "ws", projectId: "p", sessions });
      if (!first.enabled) throw new Error("expected enabled");
      expect(first.remaining).toBe(0);
      expect(first.groups).toHaveLength(3);
      for (const g of first.groups) expect(new Set(g.sessionIds.map((id) => id.split("-")[1])).size).toBe(1);
      const exportGroup = first.groups.find((g) => g.sessionIds[0].includes("export"))!;
      expect(exportGroup.name.toLowerCase()).toContain("export");

      // A newcomer joins its topic's group without reshuffling the others.
      await add("chat-export-9", "export", n++);
      const second = await groupSessions(d, { workspaceId: "ws", projectId: "p", sessions });
      if (!second.enabled) throw new Error("expected enabled");
      const exp2 = second.groups.find((g) => g.id === exportGroup.id)!;
      expect(exp2.sessionIds).toContain("chat-export-9");
      expect(exp2.sessionIds[0]).toBe("chat-export-9"); // newest first

      expect(renameSessionGroup(db, exportGroup.id, "Nightly export")).toBe(true);
      const third = await groupSessions(d, { workspaceId: "ws", projectId: "p", sessions, regroup: true });
      if (!third.enabled) throw new Error("expected enabled");
      const renamed = third.groups.find((g) => g.id === exportGroup.id)!;
      expect(renamed).toMatchObject({ name: "Nightly export", userNamed: true });

      // An empty name hands it back to automatic naming.
      renameSessionGroup(db, exportGroup.id, "");
      const fourth = await groupSessions(d, { workspaceId: "ws", projectId: "p", sessions });
      if (!fourth.enabled) throw new Error("expected enabled");
      expect(fourth.groups.find((g) => g.id === exportGroup.id)).toMatchObject({ userNamed: false });
      expect(fourth.groups.find((g) => g.id === exportGroup.id)!.name.toLowerCase()).toContain("export");
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  async function grouped(d: Parameters<typeof groupSessions>[0], sessions: Array<{ id: string; title: string }>, regroup = false) {
    const res = await groupSessions(d, { workspaceId: "ws", projectId: "p", sessions, regroup });
    if (!res.enabled) throw new Error("expected enabled");
    return res;
  }

  it("queues a rename behind a grouping call already running, so the save does not undo it", async () => {
    const { root, db, d, sessions, add } = await setup();
    try {
      let n = 0;
      for (const t of ["export", "garden", "roadmap"]) for (let i = 0; i < 3; i++) await add(`chat-${t}-${i}`, t, n++);
      const first = await grouped(d, sessions);
      const target = first.groups[0];
      // A newcomer whose embedding is slow keeps the next call busy while the rename arrives.
      await add("chat-export-9", "export", n++);
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const slow = { ...d, embed: (async (t, task, m) => { await gate; return d.embed(t, task, m); }) as EmbedFn };
      const running = grouped(slow, sessions);
      const renaming = renameGroup(db, target.id, "Picked by hand");
      release();
      await Promise.all([running, renaming]);
      const after = await grouped(d, sessions);
      expect(after.groups.find((g) => g.id === target.id)).toMatchObject({ name: "Picked by hand", userNamed: true });
      await expect(renameGroup(db, "no-such-group", "x")).rejects.toThrow("no longer exists");
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("groups with the stored vectors when embedding fails, and says so", async () => {
    const { root, db, d, sessions, add } = await setup();
    try {
      let n = 0;
      for (const t of ["export", "garden", "roadmap"]) for (let i = 0; i < 3; i++) await add(`chat-${t}-${i}`, t, n++);
      await grouped(d, sessions);
      await add("chat-export-9", "export", n++);
      const broken = { ...d, embed: (async () => { throw new Error("runtime down"); }) as EmbedFn };
      const res = await grouped(broken, sessions);
      expect(res.groups).toHaveLength(3);
      expect(res.indexingError).toBe("runtime down");
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("offers conversations in Other to the groups again", async () => {
    const { root, db, d, sessions, add } = await setup();
    try {
      let n = 0;
      for (const t of ["export", "garden", "roadmap"]) for (let i = 0; i < 3; i++) await add(`chat-${t}-${i}`, t, n++);
      const first = await grouped(d, sessions);
      const home = first.groups.find((g) => g.sessionIds.includes("chat-export-0"))!;
      // Put one conversation under Other, as an earlier clustering might have.
      db.prepare("UPDATE session_group_members SET group_id = NULL, pending = 0 WHERE session_id = 'chat-export-0'").run();
      const after = await grouped(d, sessions);
      expect(after.groups.find((g) => g.id === home.id)!.sessionIds).toContain("chat-export-0");
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("keeps a user's group name when a regroup splits the group", async () => {
    const { root, db, d, sessions, add } = await setup();
    try {
      let n = 0;
      for (const t of ["export", "garden", "roadmap"]) for (let i = 0; i < 3; i++) await add(`chat-${t}-${i}`, t, n++);
      const first = await grouped(d, sessions);
      const g = first.groups[0];
      await renameGroup(db, g.id, "Mixed bag");
      // Make that group one conversation from each topic, so no new cluster holds half of it.
      db.prepare("UPDATE session_group_members SET group_id = NULL WHERE group_id = ?").run(g.id);
      db.prepare("UPDATE session_group_members SET group_id = ? WHERE session_id IN ('chat-export-0', 'chat-garden-0', 'chat-roadmap-0')").run(g.id);
      const after = await grouped(d, sessions, true);
      expect(after.groups.filter((x) => x.name === "Mixed bag" && x.userNamed)).toHaveLength(1);
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("does not group a project with too few conversations", async () => {
    const { root, db, d, sessions, add } = await setup();
    try {
      for (let i = 0; i < 4; i++) await add(`chat-g-${i}`, "garden", i);
      const res = await groupSessions(d, { workspaceId: "ws", projectId: "p", sessions });
      expect(res).toMatchObject({ enabled: true, groups: [], tooFew: true });
    } finally {
      db.close();
      await rm(root, { recursive: true, force: true });
    }
  });
});
