/**
 * Typed IPC contract between the Electron main process and preload.
 *
 * Each invoke channel lists its argument tuple and its result (the `data` of
 * the `{ data } | { error }` envelope that `handle()` wraps it in). Main
 * registers handlers with `registerContractHandle` and preload calls them
 * with `invokeContract`, so a typo'd channel or a changed payload on either
 * side fails the build. Channels migrate here one domain at a time; the rest
 * still use the untyped `registerIpcHandle` / `invoke`.
 *
 * The types describe what a well-behaved renderer sends. Renderer content is
 * untrusted, so handlers must still validate arguments at runtime (e.g.
 * `bindChatPopoutSession` for chat:popOut) — the contract is not a guard.
 *
 * Split into three modules:
 *   - `invoke.ts`          channel → args/result (IpcContract)
 *   - `events.ts`          main → renderer events and renderer → main sends
 *   - `channel-policies.ts` runtime read/write list derived from the contract
 */
export * from "./invoke";
export * from "./events";
export * from "./channel-policies";
