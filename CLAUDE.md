# Table Tamer

Real-time WatermelonDB/SQLite inspector for React Native apps. Desktop app (Rust and Tauri) connects to RN apps via WebSocket to browse, edit, and query databases.

## Architecture

pnpm monorepo with Turborepo orchestration. Five packages:

- `packages/core` — `@table-tamer/core`: Protocol types, constants, message envelopes (no internal deps)
- `packages/client` — `@table-tamer/client`: React Native client library (depends on core)
- `packages/app` — `@table-tamer/app`: the earlier Electron app (private, no longer released, kept until the Rust one is proven on devices)
- `packages/desktop` — `@table-tamer/desktop`: the desktop app, in Rust and Tauri (private)
  - `core/`: all the logic (server, requests, data, storage), without Tauri
  - `src-tauri/`: commands, events, files, menu and updates
  - `scripts/release.mjs`: installer names, `latest.json` and the configuration that turns updates on
  - `src/state/`: sessions, tabs, unsaved edits and paging. `src/components/`: the v3 interface
  - `src/bridge.ts`: the only file that imports Tauri. `src/generated/` comes from the Rust types when `cargo test` runs
- `packages/table-tamer` — `@table-tamer/react-native`: Convenience wrapper re-exporting client + core

Dependency order: core → client → app, core → table-tamer ← client

## Tech Stack

- **Language:** TypeScript 5.8 (strict mode, ES2022 target)
- **Desktop:** Tauri 2 (Rust) + React 19 + Vite 6, plain CSS in `src/styles.css`
- **State:** Zustand 5
- **Data grid:** own component over TanStack Virtual
- **Graph:** ReactFlow 12
- **SQL editor:** CodeMirror 6
- **WebSocket:** tokio-tungstenite (server in Rust, port 8765)
- **Library bundler:** tsup (ESM + CJS dual output)
- **Package manager:** pnpm 9.15.0

## Commands

```bash
pnpm install                          # Install all dependencies
pnpm build                            # Build all packages (via Turborepo)
pnpm dev                              # Dev mode for all packages
pnpm lint                             # ESLint check
pnpm lint:fix                         # ESLint auto-fix
pnpm clean                            # Clean all dist/ outputs
pnpm --filter @table-tamer/desktop app:dev    # Run the Rust desktop app (needs Rust)
pnpm --filter @table-tamer/desktop test:rust  # Rust tests
pnpm --filter @table-tamer/desktop lint:rust  # Rust format and lint
pnpm release:patch                    # Release patch version
pnpm release:minor                    # Release minor version
pnpm dist                             # Build the installers of this system
```

## Code Conventions

- **Components:** PascalCase filenames (`TableDataGrid.tsx`, `RecordDetailDialog.tsx`)
- **Stores:** camelCase + `Store` suffix (`appStore.ts`, `settingsStore.ts`)
- **Hooks:** `use` prefix (`useAppStore.ts`, `useConnections.ts`)
- **Handlers:** `handle` prefix (`handleGetDatabaseInfo.ts`, `handleExecuteSql.ts`)
- **Type imports:** Always use `import type { ... }` for type-only imports
- **Unused vars:** Prefix with `_` (ESLint configured to allow `_`-prefixed args)
- **`any` type:** Allowed (ESLint rule is off)
- **Workspace deps:** Use `workspace:*` for internal package references

## Connection

- **Host auto-detection:** The client extracts the Mac's IP from Metro bundler's `scriptURL` via `NativeModules.SourceCode` — works automatically on iOS physical devices
- **Fallback:** Defaults to `127.0.0.1`, never `localhost`, which may resolve to another program on IPv6 (simulators, Android with `adb reverse`)
- **Manual override:** Users can pass `host` option to `connectInspector()` if auto-detection fails

## Protocol

Message-based communication over WebSocket:

- All messages extend `MessageEnvelope` with `version`, `id`, `timestamp`
- Union type: `Message = HandshakeMessage | RequestMessage | ResponseMessage`
- Request/response correlation via `requestId`
- Error responses checked with `isErrorResponse()` type guard
- The client lists what it supports in `capabilities` (`mark-pending`, `sql-args`...). The desktop app must keep working without them, because clients up to 0.6.2 send none
- UUID generation uses `crypto.randomUUID()` with React Native fallback

## Release Process

Uses `release-it` with Angular conventional changelog preset. The release pipeline:

1. Runs `pnpm lint`
2. Bumps version in root `package.json`
3. Runs `scripts/sync-versions.mjs` to sync all sub-package versions
4. Builds all packages
5. Commits, tags, and pushes

## CI

- Node 22, pnpm 9
- PR checks: lint, build, tests, Rust checks and installers for the three systems. None of them run while the PR is a draft
- Release: each merge to `main` bumps the version, publishes to npm and builds the installers. See `docs/releasing.md`
- Pre-commit hook (Husky): runs `pnpm lint`

## Tests

Uses Vitest with one project per package. Tests cover `core`, `client`, `table-tamer` and `desktop` (app is excluded). The projects are listed in `vitest.config.ts`.

```bash
pnpm test                             # Run all tests
pnpm test:watch                       # Watch mode
pnpm --filter @table-tamer/core test  # Run tests for a specific package
```

`packages/core/fixtures/` has messages recorded from real clients. The TypeScript and the Rust tests read the same files.

Test files live in `src/__tests__/` within each package.

## Security

- **Writes:** `updateRecord` and `deleteRecords` go through WatermelonDB models, so the app sees the change. Without `markPending`, `_status`, `_changed` and `updated_at` stay as they were. The stored row is read first, so an edit never undoes what SQL changed. Tables without a registered model use SQL with `?` placeholders, which the app does not observe
- **Read-only mode:** Pass `readOnly: true` to `connectInspector()` to block all write operations (update, delete, write SQL)
- **SQL console:** `execute_sql` in read-only mode only allows statements that `sqlKind()` classifies as reads (SELECT, VALUES, EXPLAIN of anything but a PRAGMA, WITH ... SELECT and a list of PRAGMAs)

## Post-Development Checklist

After finishing any feature, bugfix, or refactor, always:

1. **Run tests:** `pnpm build && pnpm test` — fix any failures
2. **Check coverage:** `pnpm test:coverage` — add tests for new/changed code, maintain 100%
3. **Run lint:** `pnpm lint` — fix any new errors (pre-existing app warnings are ok)
4. **Check for regressions:** Review existing tests that touch modified modules
5. **Update docs:** If the change affects public API, update README.md, CLAUDE.md, and docs/
6. **Update roadmap:** If the change resolves a roadmap item, mark it as done in `docs/roadmap/README.md`
