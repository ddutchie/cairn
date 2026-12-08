/**
 * Topic groups for a project's conversations. Each session's exchange vectors
 * (agent/session-search.ts) are averaged into one vector, clustered, and the groups
 * stored so the sidebar stays stable: a new conversation joins the nearest
 * existing group, and the project is only re-clustered when asked or when
 * enough new conversations fit no group. A name the user gave a group survives
 * re-clustering when most of the group survives too.
 */
import { randomUUID } from "node:crypto";
import { getSessionEmbeddingsForWorkspace } from "../db/embeddings-queries";
import {
  getSessionGroupMembers, getSessionGroups, saveSessionGrouping,
  type GroupScope, type SessionGroupMemberRow, type SessionGroupRow,
} from "../db/session-group-queries";
import type { SessionGroupsResult } from "../../shared/agent/session-wire";
import { centerVectors, centroidOf, clusterVectors, dot, nameGroups, normalize, sessionVector } from "./session-cluster";
import { exchangesOf, indexSessions, readSession, type SessionIndexDeps } from "../agent/index";

/** Fewer embedded conversations than this and the project is not grouped: a short list needs no topics. */
export const MIN_SESSIONS = 8;
/** Below this (centred cosine), a conversation joins no group however close the nearest one is. */
const ASSIGN_FLOOR = 0.05;
/** How far below a group's loosest member (measured leave-one-out) a newcomer may sit and still join it. */
const ASSIGN_SLACK = 0.03;
/** Exchanges embedded per call; the renderer calls again while some remain. */
const INDEX_BUDGET = 96;

export interface GroupSessionsRequest {
  workspaceId: string;
  projectId: string | null;
  /** The project's conversations, newest first: engine session id and the title the list shows. */
  sessions: Array<{ id: string; title: string }>;
  regroup?: boolean;
}

const locks = new Map<string, Promise<unknown>>();
function serial<T>(key: string, run: () => Promise<T>): Promise<T> {
  const next = (locks.get(key) ?? Promise.resolve()).catch(() => undefined).then(run);
  locks.set(key, next);
  return next.finally(() => { if (locks.get(key) === next) locks.delete(key); });
}

export function groupSessions(d: SessionIndexDeps, req: GroupSessionsRequest, budget = INDEX_BUDGET): Promise<SessionGroupsResult> {
  const scope: GroupScope = { workspaceId: req.workspaceId, projectId: req.projectId ?? "", model: d.model };
  return serial(`${scope.workspaceId}:${scope.projectId}:${scope.model}`, async () => {
    const ids = req.sessions.map((s) => s.id);
    const { remaining } = await indexSessions(d, ids, budget);
    return regroupScope(d, scope, req, remaining);
  });
}

async function regroupScope(d: SessionIndexDeps, scope: GroupScope, req: GroupSessionsRequest, remaining: number): Promise<SessionGroupsResult> {
  const order = new Map(req.sessions.map((s, i) => [s.id, i]));
  const titles = new Map(req.sessions.map((s) => [s.id, s.title]));

  // One vector per listed session that has been embedded.
  const chunks = new Map<string, Array<{ idx: number; vector: number[] }>>();
  for (const row of getSessionEmbeddingsForWorkspace(d.db, scope.workspaceId, d.model)) {
    if (!order.has(row.sessionId)) continue;
    (chunks.get(row.sessionId) ?? chunks.set(row.sessionId, []).get(row.sessionId)!).push({ idx: row.chunkIdx, vector: row.vector });
  }
  const raw = new Map<string, Float32Array>();
  for (const [id, c] of chunks) { const v = sessionVector(c); if (v) raw.set(id, v); }
  const vecIds = [...raw.keys()].sort((a, b) => order.get(a)! - order.get(b)!);
  if (vecIds.length < MIN_SESSIONS) return { enabled: true, groups: [], remaining, tooFew: true };
  // Work in centred space (see centerVectors); the mean moves slowly as conversations arrive.
  const centred = centerVectors(vecIds.map((id) => raw.get(id)!));
  const vecs = new Map(vecIds.map((id, i) => [id, centred[i]]));

  const stored = getSessionGroups(d.db, scope);
  const storedMembers = getSessionGroupMembers(d.db, scope).filter((m) => vecs.has(m.sessionId));
  const groupIds = new Set(stored.map((g) => g.id));
  const memberOf = new Map<string, SessionGroupMemberRow>();
  for (const m of storedMembers) memberOf.set(m.sessionId, { ...m, groupId: m.groupId && groupIds.has(m.groupId) ? m.groupId : null });

  let groups: SessionGroupRow[] = stored;
  const neverClustered = memberOf.size === 0;
  if (req.regroup || neverClustered) {
    ({ groups } = recluster(vecIds, vecs, stored, memberOf));
  } else {
    // Newcomers join the nearest group they sit close enough to. Centroids are taken afresh: the
    // centring mean has moved since they were stored.
    const membersByGroup = byGroup(memberOf);
    const floors = new Map<string, number>();
    for (const g of groups) {
      const ms = membersByGroup.get(g.id) ?? [];
      if (ms.length) g.centroid = Array.from(centroidOf(ms.map((id) => vecs.get(id)!)));
      floors.set(g.id, Math.max(ASSIGN_FLOOR, loosestLeaveOneOut(ms.map((id) => vecs.get(id)!)) - ASSIGN_SLACK));
    }
    for (const id of vecIds) {
      if (memberOf.has(id)) continue;
      const v = vecs.get(id)!;
      let best: { id: string; sim: number } | undefined;
      for (const g of groups) {
        const sim = dot(v, g.centroid);
        const floor = floors.get(g.id) ?? 1;
        if (sim >= floor && (!best || sim > best.sim)) best = { id: g.id, sim };
      }
      memberOf.set(id, { sessionId: id, groupId: best?.id ?? null, pending: !best });
    }
    const pending = [...memberOf.values()].filter((m) => m.pending).length;
    if (pending >= Math.max(6, Math.ceil(vecIds.length * 0.25))) ({ groups } = recluster(vecIds, vecs, stored, memberOf));
  }

  // Centroids follow their members; a group left with fewer than two goes back to "Other".
  const membersByGroup = byGroup(memberOf);
  groups = groups.filter((g) => {
    const ms = membersByGroup.get(g.id) ?? [];
    if (ms.length < 2) { for (const id of ms) memberOf.set(id, { sessionId: id, groupId: null, pending: false }); return false; }
    g.centroid = Array.from(centroidOf(ms.map((id) => vecs.get(id)!)));
    return true;
  });

  // Name the groups that have no name yet (new, or handed back to automatic naming).
  const unnamed = groups.filter((g) => g.nameSource === "auto" && !g.name);
  if (unnamed.length) {
    // Titles alone are thin (many chats keep a blank or first-line title), so each session reads as
    // its title plus its opening message.
    const docs = new Map<string, string>();
    await Promise.all(vecIds.map(async (id) => docs.set(id, `${titles.get(id) ?? ""} ${await openingMessage(d.root, id)}`.trim())));
    const names = nameGroups(unnamed.map((g) => {
      const ms = membersByGroup.get(g.id) ?? [];
      const central = ms.reduce((a, b) => (dot(vecs.get(b)!, g.centroid) > dot(vecs.get(a)!, g.centroid) ? b : a), ms[0]);
      return { titles: ms.map((id) => docs.get(id) ?? ""), centralTitle: titles.get(central) || docs.get(central) || "" };
    }), [...docs.values()]);
    unnamed.forEach((g, i) => { g.name = names[i]; });
  }

  saveSessionGrouping(d.db, scope, groups, [...memberOf.values()]);

  const out = groups.map((g) => ({
    id: g.id,
    name: g.name,
    userNamed: g.nameSource === "user",
    sessionIds: (membersByGroup.get(g.id) ?? []).sort((a, b) => order.get(a)! - order.get(b)!),
  }));
  // Groups with the most recent conversation first.
  out.sort((a, b) => order.get(a.sessionIds[0])! - order.get(b.sessionIds[0])!);
  return { enabled: true, groups: out, remaining };
}

/** The first user message of a session, trimmed for naming; empty when the log cannot be read. */
async function openingMessage(root: string, sessionId: string): Promise<string> {
  const log = await readSession(root, sessionId).catch(() => undefined);
  const first = log ? exchangesOf(log.records)[0]?.text ?? "" : "";
  return first.split("\nAssistant:")[0].replace(/^User:\s*/, "").slice(0, 400);
}

function byGroup(memberOf: Map<string, SessionGroupMemberRow>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of memberOf.values()) if (m.groupId) (out.get(m.groupId) ?? out.set(m.groupId, []).get(m.groupId)!).push(m.sessionId);
  return out;
}

/**
 * How close a group's loosest member sits to the centroid of the other members. A member always
 * scores high against a centroid it helped make, so this is the fair bar for a newcomer.
 */
function loosestLeaveOneOut(members: Float32Array[]): number {
  if (members.length < 2) return 1;
  const sum = new Float32Array(members[0].length);
  for (const v of members) for (let i = 0; i < sum.length; i++) sum[i] += v[i];
  let min = 1;
  for (const v of members) {
    const rest = normalize(Float32Array.from(sum, (x, i) => x - v[i]));
    min = Math.min(min, dot(v, rest));
  }
  return min;
}

/**
 * Cluster every embedded session afresh. A new cluster takes over the id (and a user's name) of the
 * stored group it shares most members with, when they share at least half of the smaller one.
 */
function recluster(
  vecIds: string[],
  vecs: Map<string, Float32Array>,
  stored: SessionGroupRow[],
  memberOf: Map<string, SessionGroupMemberRow>,
): { groups: SessionGroupRow[] } {
  const { groups: clusters } = clusterVectors(vecIds.map((id) => vecs.get(id)!));
  const oldMembers = byGroup(memberOf);
  const pairs: Array<{ k: number; g: SessionGroupRow; overlap: number }> = [];
  clusters.forEach((cl, k) => {
    const ids = new Set(cl.map((i) => vecIds[i]));
    for (const g of stored) {
      const om = oldMembers.get(g.id) ?? [];
      const overlap = om.filter((id) => ids.has(id)).length;
      if (overlap > 0 && overlap * 2 >= Math.min(ids.size, om.length)) pairs.push({ k, g, overlap });
    }
  });
  pairs.sort((a, b) => b.overlap - a.overlap);
  const takenK = new Set<number>(), takenG = new Set<string>();
  const matched = new Map<number, SessionGroupRow>();
  for (const p of pairs) {
    if (takenK.has(p.k) || takenG.has(p.g.id)) continue;
    takenK.add(p.k); takenG.add(p.g.id);
    matched.set(p.k, p.g);
  }
  for (const id of vecIds) memberOf.set(id, { sessionId: id, groupId: null, pending: false });
  const groups = clusters.map((cl, k) => {
    const prev = matched.get(k);
    const g: SessionGroupRow = prev?.nameSource === "user"
      ? { id: prev.id, name: prev.name, nameSource: "user", centroid: [] }
      : { id: prev?.id ?? randomUUID(), name: "", nameSource: "auto", centroid: [] };
    for (const i of cl) memberOf.set(vecIds[i], { sessionId: vecIds[i], groupId: g.id, pending: false });
    return g;
  });
  return { groups };
}
