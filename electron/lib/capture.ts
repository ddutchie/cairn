/**
 * Desktop "capture that files itself": raw text from Quick Capture goes in, a
 * validated `CaptureProposal` comes out for the user to confirm. Builds the same
 * `CaptureContext` as mobile (projects, tags, related notes, project scores),
 * asks the saved AI connection once, and validates the reply with the shared
 * `normalizeProposal`. Never throws for AI reasons: no AI, offline, timeout or
 * junk output all degrade to the shared plain-note fallback. Reads only; the
 * renderer writes what the user confirms.
 */
import type Database from "better-sqlite3";
import { getProjects } from "../db/workspace-queries";
import { getColumns } from "../db/board-queries";
import { getTags } from "../db/tags-queries";
import { noteKeywordHits } from "../embeddings/hybrid";
import { queryTerms } from "../../shared/notes/text";
import { localDate } from "../../shared/today/brief";
import { buildCaptureJsonPrompt, parseCaptureReply } from "../../shared/capture/prompt";
import { fallbackProposal, normalizeProposal } from "../../shared/capture/proposal";
import { scoreProjects, termOverlap } from "../../shared/capture/rank";
import type { CaptureCandidate, CaptureContext, CaptureProposal } from "../../shared/capture/types";

/** Past this the model is too slow for a "quick" capture: show the plain-note fallback. */
export const CAPTURE_AI_TIMEOUT_MS = 15_000;
/** Related-note search gets a short budget; the embeddings worker may still be starting. */
const RELATED_TIMEOUT_MS = 2_500;
const CANDIDATE_COUNT = 6;
const QUERY_CHARS = 500;
const LEXICAL_TERMS = 5;
/**
 * bge-small cosines for unrelated notes sit around 0.6 and strong matches near
 * 0.9, so this maps a best-section cosine onto the 0–1 rank `scoreProjects`
 * expects. A first guess, tuned by use.
 */
const COSINE_FLOOR = 0.6;
const COSINE_SPAN = 0.3;

export interface CaptureRequest {
  workspaceId: string;
  text: string;
  /** The project on screen, the destination when nothing ranks. */
  activeProjectId?: string | null;
}

/** A related-note hit: `score` is the dense cosine, 0 for keyword-only hits. */
export interface RelatedHit {
  noteId: string;
  title: string;
  score: number;
  /** Body text, when known: keyword hits are ranked by how many terms the whole note holds. */
  text?: string;
}

export interface CaptureDeps {
  /** Semantic related notes. May throw or be slow; both fall back to keyword search. */
  related: (workspaceId: string, query: string, k: number) => Promise<RelatedHit[]>;
  /** One model call returning raw text, or null when AI isn't set up. */
  ask: (prompt: string, signal: AbortSignal) => Promise<string | null>;
}

function withTimeout<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      () => { clearTimeout(timer); resolve(fallback); },
    );
  });
}

function projectOf(db: Database.Database, noteIds: string[]): Map<string, string> {
  if (noteIds.length === 0) return new Map();
  const rows = db
    .prepare(`SELECT id, project_id FROM notes WHERE id IN (${noteIds.map(() => "?").join(",")}) AND deleted_at IS NULL`)
    .all(...noteIds) as { id: string; project_id: string }[];
  return new Map(rows.map((r) => [r.id, r.project_id]));
}

async function findCandidates(
  db: Database.Database,
  workspaceId: string,
  text: string,
  known: ReadonlySet<string>,
  deps: CaptureDeps,
): Promise<CaptureCandidate[]> {
  const query = text.slice(0, QUERY_CHARS);
  const terms = [...new Set(queryTerms(query).filter((t) => t.length >= 4))].slice(0, LEXICAL_TERMS);
  const toCandidates = (hits: RelatedHit[]): CaptureCandidate[] => {
    const projects = projectOf(db, hits.map((h) => h.noteId));
    const out: CaptureCandidate[] = [];
    for (const h of hits) {
      const projectId = projects.get(h.noteId);
      if (!projectId || !known.has(projectId)) continue;
      const dense = Math.min(1, Math.max(0, (h.score - COSINE_FLOOR) / COSINE_SPAN));
      out.push({ noteId: h.noteId, title: h.title, projectId, rank: Math.max(dense, termOverlap(terms, h.text ? `${h.title} ${h.text}` : h.title)) });
    }
    return out.sort((a, b) => b.rank - a.rank).slice(0, CANDIDATE_COUNT);
  };

  const semantic = toCandidates(await withTimeout(deps.related(workspaceId, query, CANDIDATE_COUNT), RELATED_TIMEOUT_MS, []));
  if (semantic.length > 0) return semantic;

  if (terms.length === 0) return [];
  const keyword = noteKeywordHits(db, workspaceId, terms.join(" ")).map((h) => ({ noteId: h.id, title: h.title, score: 0, text: h.text }));
  return toCandidates(keyword).filter((c) => c.rank > 0);
}

export async function buildCaptureContext(
  db: Database.Database,
  req: CaptureRequest,
  deps: CaptureDeps,
): Promise<CaptureContext> {
  const projects = getProjects(db, req.workspaceId)
    .filter((p) => !p.archivedAt)
    .map((p) => ({
      id: p.id,
      name: p.name,
      columns: getColumns(db, p.id).map((c) => ({ id: c.id, name: c.name, type: c.type })),
    }));
  const known = new Set(projects.map((p) => p.id));
  const candidates = await findCandidates(db, req.workspaceId, req.text, known, deps);
  return {
    projects,
    tags: getTags(db, req.workspaceId).map((t) => t.name),
    candidates,
    projectScores: scoreProjects(candidates),
    recentProjectId: req.activeProjectId && known.has(req.activeProjectId) ? req.activeProjectId : null,
    today: localDate(new Date()),
  };
}

/**
 * Propose where captured text goes and what it becomes. Returns null only when
 * the workspace has no projects to file into.
 */
export async function proposeCapture(
  db: Database.Database,
  req: CaptureRequest,
  deps: CaptureDeps,
): Promise<CaptureProposal | null> {
  const text = req.text.trim();
  if (!text) return null;
  const ctx = await buildCaptureContext(db, { ...req, text }, deps);
  if (ctx.projects.length === 0) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CAPTURE_AI_TIMEOUT_MS);
  try {
    const reply = await Promise.race([
      deps.ask(buildCaptureJsonPrompt(text, ctx), controller.signal),
      new Promise<null>((resolve) => controller.signal.addEventListener("abort", () => resolve(null))),
    ]);
    if (!reply) return fallbackProposal(text, ctx);
    return normalizeProposal(parseCaptureReply(reply), ctx, text) ?? fallbackProposal(text, ctx);
  } catch {
    return fallbackProposal(text, ctx);
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}
