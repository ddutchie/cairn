/**
 * Read-only queries for the mobile MVP screens.
 * All queries exclude tombstoned (deleted_at) and archived rows.
 */

/**
 * Domain modules split out of this file. Every import path that used to read
 * from `./queries` keeps working through these re-exports.
 */
export * from "./queries/common";
export * from "./queries/tags";
export * from "./queries/projects";
export * from "./queries/notes";
export * from "./queries/search";
export * from "./queries/cards";
export * from "./queries/context";
export * from "./queries/sync";
export * from "./queries/user-style";

// Leaf modules re-exported before the split (kept for existing importers).
export * from "./types";
export * from "./graph-queries";
export * from "./breakout";
export * from "./embeddings-queries";
export { appendToStyleGuide } from "@cairn/shared/user-style";
