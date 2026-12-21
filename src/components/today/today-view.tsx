"use client";

/**
 * The Today view: one brief per workspace, written by the built-in Today
 * automation (`electron/lib/today.ts`). A headline naming the first decision,
 * four stat tiles, the cairn stack, the day strip (free time first), the three
 * lanes (Need you as decisions, Prepared for you, Moving without you), and
 * Your projects (facts Cairn computes itself). A draft that answers a decision
 * sits on that decision's choice, not in Prepared. Items carry the project
 * they belong to. While a run gathers, items arrive one tool call at a time
 * (`today:updated`). When Today is off the view shows its setup instead.
 *
 * Every action here is local or goes through chat: drafts are copied, or handed
 * to a chat session that asks before it posts anything.
 */

// Domain modules split out of this file; existing imports keep working.
export * from "./view/core";
export * from "./view/marks";
export * from "./view/brief";
export * from "./view/day-strip";
export * from "./view/primitives";
export * from "./view/settings";
export * from "./view/setup";
export * from "./view/cards";
