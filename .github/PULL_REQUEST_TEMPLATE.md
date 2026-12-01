## What does this PR do?

<!-- A short description of what changed and why. 1–3 sentences is enough for small changes. -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Refactor / code quality
- [ ] Docs / changelog
- [ ] Tests

## Screenshots / recording

<!-- For any UI change, include a screenshot or short screen recording. Delete this section if not applicable. -->

## Checklist

- [ ] `npm run type-check:all` passes
- [ ] `npm run lint` passes
- [ ] `npm test` passes (runs `npm run compile` first so `electron/bundle-guard.test.ts` actually executes — `npm run test:bundle` to run just that)
- [ ] `npm run test:e2e` passes (run before merging UI changes or cutting a release)
- [ ] If this ships a **major, user-facing feature**: added an entry to `scripts/features.config.js` so it appears in the "What's New" modal (generated JSON — run `node scripts/generate-features.js`)
- [ ] No hardcoded colours — CSS variables only (`var(--accent)`, `var(--text-primary)`, etc.)
- [ ] Type scale and elevation tokens only: `text-2xs`/`xs`/`sm`/`base`, `shadow-elev-1/2/3`; no `text-[Npx]` or arbitrary `text-[Nrem]`
- [ ] New IPC handlers wrapped in `handle()` and return `IpcResult<T>`
- [ ] New DB migrations appended (not edited) in `schema.ts`
- [ ] New SQL goes in the `electron/db/*-queries.ts` modules (shared by the app and the MCP server); never construct a `Database` instance outside `db/client.ts` (Electron), `mcp-server.ts` (MCP runtime) or the read-only probe in `mcp/db.ts`
- [ ] New `dependencies` or `devDependencies` added to `ROLE_MAP` in `scripts/generate-licenses.js` and `licenses.json` regenerated
- [ ] New Cairn tools follow the checklist in [CONTRIBUTING.md](https://github.com/ddutchie/cairn/blob/main/CONTRIBUTING.md#adding-a-new-mcp--ai-chat-tool)
- [ ] If you added/removed an `external` package in `scripts/compile-electron.js`: updated the appropriate allowlist group (`RUNTIME_PROVIDED` / `OPTIONAL_TRANSITIVE` / `SUBPROCESS_ONLY` / `SHIPPED_NATIVE`) in `electron/bundle-guard.test.ts` and (if `SHIPPED_NATIVE`) shipped the package via `electron-builder.yml`

## Notes for reviewer

<!-- Anything you're unsure about, decisions you'd like feedback on, or areas to pay extra attention to. Delete if not needed. -->
