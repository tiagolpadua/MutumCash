# AGENTS.md

Guidance for AI coding agents working on MutumCash. Humans: see [README.md](README.md) and [CONTRIBUTING.md](CONTRIBUTING.md).

MutumCash is an open-source, 100% local personal finance desktop app (Electron + React + SQLite). The UI ships in English, Portuguese (Brazil) and Spanish, with one currency per installation. **English is the source language** for code, comments, docs, commit messages and the API contract.

Read [ARCHITECTURE.md](docs/ARCHITECTURE.md) before making structural changes; it is the source of truth for layers, data model and i18n. This file only lists what you need to work safely.

## Commands

Node >= 22 (`.nvmrc`). Tests run under Electron's Node (`ELECTRON_RUN_AS_NODE=1`) so `better-sqlite3` matches the Electron ABI — always use the npm scripts, never `npx vitest` directly.

```bash
npm install            # postinstall downloads Electron and rebuilds better-sqlite3
npm run dev            # run the app (unset ELECTRON_RUN_AS_NODE if the window does not open)
npm test               # all tests (node + renderer projects)
npm run typecheck      # node + web tsconfigs
npm run lint           # oxlint --deny-warnings + oxfmt --check (any warning fails)
npm run lint:fix       # auto-fix lint and formatting
npm run verify         # typecheck + lint + coverage — the gate CI runs
npm run db:generate    # generate a SQL migration after editing src/core/db/schema.ts
```

Run a single test file: `npm test -- tests/core/accounts.test.ts`.

**Before declaring work done, `npm run verify` must pass.** Git hooks: pre-commit runs oxlint + oxfmt, pre-push runs typecheck + tests.

## Layout and layer rules

```
src/shared/    contract (api.ts), zod schemas, money, dates, errors, i18n + locales/   — no Node, no Electron
src/core/      db/, services/, handlers.ts, invoke.ts, watch.ts                         — plain Node, NEVER imports electron
src/main/      Electron window, paths, IPC wiring (ipc.ts)
src/preload/   exposes window.api (invoke + onDataChanged) only
src/renderer/  React app: routes/, components/ (ui/ = shadcn), lib/, stores/, hooks/
drizzle/       generated SQL migrations (committed; never hand-edit generated files)
tests/         core/, main/, shared/, renderer/, helpers/
docs/superpowers/  specs/ and plans/ per feature (archived/ when done)
```

- `src/core` must not import `electron` (enforced by `tests/core/no-electron.test.ts`). It is reused by the future MCP server and CLI.
- The renderer never touches the database and never imports `@core`; it only calls `window.api.invoke(name, input)` via `src/renderer/src/lib/api.ts`.
- Aliases: `@shared/*` everywhere, `@core/*` in main and tests, `@renderer/*` in the renderer.

## Adding or changing an operation

Every operation goes through one contract, `src/shared/api.ts`:

1. Add the entry in `api` with `defineOp<Output>()({ description, input, destructive })`. The **English description** doubles as MCP/CLI tool documentation — write it for an AI reader (units, defaults, what it returns). Set `destructive: true` for anything deleting or irreversible.
2. Put input schemas in `src/shared/schemas/`.
3. Implement the rule in `src/core/services/` and register it in `src/core/handlers.ts` (the `Handlers` type forces every op to have a handler).
4. Test the service against an in-memory DB (`createTestDb()` / `createEmptyDb()` from `tests/helpers/db.ts`).

`invoke` always returns a `Result` (`{ ok: true, data }` or `{ ok: false, error }`); nothing is thrown across IPC.

## Conventions that are easy to break

- **Money is integer minor units**, never floats. TypeScript names are `*Minor` (`amountMinor`, `initialBalanceMinor`); the SQL columns keep legacy `*_cents` names on purpose — do not rename them. Balances are computed with SQL `SUM`, never stored. Use helpers in `src/shared/money.ts`.
- **Errors carry i18n keys, not text.** Throw `AppError(code, key, params)` from core; every key used in `src/core` must exist in `en.json` (tested).
- **No hard-coded UI text.** Every user-facing string (JSX text, `aria-label`, `placeholder`, `title`) lives in `src/shared/locales/{en,pt-BR,es}.json`. A test scans `src/renderer/src/**/*.tsx` (except `components/ui/`). When adding a key, add it to **all three** locale files — the completeness test requires identical keys and no empty values.
- **Formatting** uses `Intl` with `formattingLocale(language, region)` and date-fns locales from `src/renderer/src/lib/format.ts`; don't hard-code locales or currency symbols.
- **Schema changes:** edit `src/core/db/schema.ts`, then `npm run db:generate`, and commit the generated SQL and snapshot in `drizzle/`.
- `components/ui/` is shadcn code; prefer composing it over rewriting it.

## Testing and coverage

- Coverage threshold is **80%** for lines, branches, functions and statements (`vitest.config.mts`). Don't lower it; when you add tests for a renderer file, add that file to `coverage.include`.
- Two Vitest projects: `node` (`tests/**/*.test.ts`, excluding renderer) and `renderer` (jsdom, `tests/renderer/**`, setup in `tests/renderer/setup.ts`).
- Add or update tests with every change.

## Feature workflow

Follow these rules for every feature, in this order:

1. **Start from local `dev`.** Every feature branch is created from the local `dev` branch, never from `main` or `origin/*`. This overrides any plan or spec that says to branch from (or rebase onto) `main`.
2. **Work in a worktree.** Never develop a feature directly in the main checkout. Create one git worktree per feature under `.worktrees/` at the repository root:

   ```bash
   git worktree add .worktrees/<feature-name> -b feat/<feature-name> dev
   ```

   Run `npm install` inside the new worktree before building or testing.

3. **Done means `npm run verify` passes.** A feature is not complete until `npm run verify` (typecheck + lint + tests with coverage) succeeds in its worktree. Never merge with failing checks.
4. **Merge into local `dev`, no pull request.** When the feature is complete, merge its branch into the local `dev` branch. Do not open a PR, and do not merge into or push `main` unless explicitly asked.
5. **Clean up after the merge.**
   - Remove the worktree (`git worktree remove .worktrees/<feature-name>`) and delete its merged branch (`git branch -d feat/<feature-name>`).
   - Move the feature's spec and plan to `docs/superpowers/specs/archived/` and `docs/superpowers/plans/archived/` (with `git mv`), and commit that on `dev`.

## Git

- Conventional commit prefixes: `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, `chore:`.
- The maintainer often commits while work is in progress — check `git log` / `git status` before assuming what is or isn't committed.
- Feature designs and implementation plans live in `docs/superpowers/specs/` and `docs/superpowers/plans/`. Plans written before the i18n stage may assume old names (`*Cents`, Portuguese error messages) — re-check them against the current code before executing.
