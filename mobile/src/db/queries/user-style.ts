/**
 * Mobile DB queries: user style.
 *
 * Split out of `mobile/src/db/queries.ts`, which re-exports every domain so
 * existing `@/db/queries` imports keep working.
 */
import { getDb } from "../index";
import { SQL_USER_STYLE_UPSERT } from "@cairn/shared/sql/statements";
import { appendToStyleGuide } from "@cairn/shared/user-style";

export interface UserStyleRow {
  id: string;
  persona: { name?: string; role?: string; context?: string; audiences?: string } | null;
  fullGuide: string;
  cheatsheet: string;
  source: string;
  updatedAt: string;
}

export function getUserStyle(): UserStyleRow | null {
  const row = getDb().getFirstSync<{
    id: string;
    persona_json: string | null;
    full_guide: string | null;
    cheatsheet: string | null;
    source: string;
    updated_at: string;
    deleted_at: string | null;
  }>(
    `SELECT id, persona_json, full_guide, cheatsheet, source, updated_at, deleted_at
     FROM user_style WHERE id = 'global' AND deleted_at IS NULL`,
  );
  if (!row) return null;
  let persona: UserStyleRow["persona"] = null;
  if (row.persona_json) {
    try {
      persona = JSON.parse(row.persona_json) as UserStyleRow["persona"];
    } catch {
      persona = null;
    }
  }
  return {
    id: row.id,
    persona,
    fullGuide: row.full_guide ?? "",
    cheatsheet: row.cheatsheet ?? "",
    source: row.source ?? "none",
    updatedAt: row.updated_at,
  };
}

export function saveUserStyle(input: {
  persona?: UserStyleRow["persona"];
  fullGuide?: string;
  cheatsheet?: string;
  source: string;
}): UserStyleRow | null {
  const existing = getUserStyle();
  const personaJson =
    input.persona !== undefined
      ? JSON.stringify(input.persona)
      : existing?.persona
        ? JSON.stringify(existing.persona)
        : null;
  const fullGuide = input.fullGuide !== undefined ? input.fullGuide : (existing?.fullGuide ?? "");
  const cheatsheet = input.cheatsheet !== undefined ? input.cheatsheet : (existing?.cheatsheet ?? "");
  const now = new Date().toISOString();
  getDb().runSync(
    `${SQL_USER_STYLE_UPSERT}`,
    "global",
    personaJson,
    fullGuide,
    cheatsheet,
    input.source,
    now,
  );
  return getUserStyle();
}

export function appendUserStyleObservation(
  section: string | undefined,
  content: string,
): { row: UserStyleRow | null; updated: boolean; reason?: string } {
  const trimmed = content.trim();
  if (!trimmed) return { row: getUserStyle(), updated: false, reason: "Empty content — no change." };
  const existing = getUserStyle();
  const existingGuide = existing?.fullGuide ?? "";
  const nextGuide = appendToStyleGuide(existingGuide, section, trimmed);
  if (nextGuide === existingGuide) {
    return { row: existing, updated: false, reason: "Observation already present — no change." };
  }
  const source = existing && existing.source !== "none" ? existing.source : "manual";
  const row = saveUserStyle({ fullGuide: nextGuide, source });
  return { row, updated: true };
}
