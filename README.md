# MutumCash

A personal finance desktop app in the style of Organizze that runs **100% locally**. Your data lives in a SQLite file on your computer: there is no account, no server and no cloud sync.

## Status

**Stage 1 of 3 complete:** foundation + accounts and transactions.

| Stage | Scope                                                                             | Status  |
| ----- | --------------------------------------------------------------------------------- | ------- |
| 1     | Foundation, accounts, transactions (income/expense), balances and monthly summary | ✅ Done |
| 2     | Backup and restore (`.zip` with a consistent copy of the database)                | Planned |
| 3     | Operating the app through AI: MCP server (stdio and local HTTP) and CLI           | Planned |

Credit cards, statements, installments, recurrence, transfers, budgets and tags already have tables in the schema, but no screens or rules yet.

## Features (stage 1)

- **Overview:** the month's income, expenses and net result; current balance and projected end-of-month balance; balance per account; recent transactions.
- **Accounts:** create, edit, archive and delete (only when they have no transactions). A negative initial balance is allowed.
- **Transactions:** income and expenses per account, with category, date, notes and a paid flag. Filter by account and navigate by month.
- Default categories created on first run.
- The screen refreshes on its own when another process writes to the database.
- Light/dark theme following the system. Interface in Portuguese, amounts in BRL.

## Stack

| Layer   | Technologies                                                                                                                                                                |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base    | Electron 45, electron-vite 6, Vite 8, TypeScript 6, electron-builder                                                                                                        |
| UI      | React 19, shadcn/ui (Radix) + Tailwind CSS v4, React Router (`HashRouter`), TanStack Query and Table, react-hook-form + zod, Zustand, date-fns (ptBR), lucide-react, sonner |
| Data    | SQLite via better-sqlite3 + Drizzle ORM (migrations with drizzle-kit)                                                                                                       |
| Quality | Vitest, oxlint, oxfmt                                                                                                                                                       |

## Architecture at a glance

```
renderer (React)  ──window.api──▶  preload  ──IPC──▶  main  ──▶  core (plain Node)  ──▶  SQLite
```

- **`src/core/`** is the core: database, services with the business rules, `handlers` and `invoke`. It never imports `electron`, so that the UI, the future MCP server and the CLI are just different channels to the same operations.
- **`src/shared/api.ts`** is the contract: each operation has a description in Portuguese, a zod input schema and a destructive flag.
- The renderer runs with `contextIsolation`, `sandbox` and without `nodeIntegration`, and only sees the operations in the contract.
- Money is always an **integer number of cents**; balances are always computed with `SUM` in SQL, never stored.

Details and rationale in [ARCHITECTURE.md](ARCHITECTURE.md). Designs and plans for each stage in [`docs/superpowers/`](docs/superpowers/).

## Structure

```
src/
  shared/     contract (api.ts), zod schemas, money, dates, errors   (no Node, no Electron)
  core/       db/ (schema, client, seed), services/, handlers.ts, invoke.ts, watch.ts
  main/       window, paths and IPC registration
  preload/    exposes window.api from the contract
  renderer/   React app: routes/, components/ (ui/ = shadcn), lib/, stores/, hooks/
drizzle/      generated SQL migrations (versioned)
tests/        shared/, core/, main/ (Vitest, Node) and renderer/ (Vitest, jsdom)
```

## Getting started

### Prerequisites

- Node.js 22 or newer, and npm. The version used in development and CI is in `.nvmrc`.
- `better-sqlite3` is a native module. The `postinstall` script builds it for Electron; if no prebuilt binary is available, building locally requires the platform's build tools (on macOS, `xcode-select --install`).

### Install and run

```bash
npm install
npm run dev
```

> `npm run dev` **cannot** run with the `ELECTRON_RUN_AS_NODE` variable set (this happens in some VS Code integrated terminals). If the app doesn't open, run `unset ELECTRON_RUN_AS_NODE`.

## Scripts

| Command                                           | What it does                                                   |
| ------------------------------------------------- | -------------------------------------------------------------- |
| `npm run dev`                                     | Opens the app in development mode, with HMR                    |
| `npm start`                                       | Previews the production build                                  |
| `npm test`                                        | Runs the tests (Vitest using the Electron binary in Node mode) |
| `npm run verify`                                  | Typecheck + lint + tests with coverage (same as CI)            |
| `npm run test:coverage`                           | Runs the tests with coverage (fails below 80%)                 |
| `npm run typecheck`                               | Type-checks main/core and the renderer                         |
| `npm run lint` / `npm run lint:fix`               | oxlint (warnings fail) + oxfmt (check / fix)                   |
| `npm run db:generate`                             | Generates a new migration from `src/core/db/schema.ts`         |
| `npm run build`                                   | Typecheck + electron-vite build                                |
| `npm run build:unpack`                            | Builds the packaged app without an installer (for testing)     |
| `npm run build:mac` / `build:win` / `build:linux` | Builds the installers (dmg/zip, nsis, AppImage/deb/rpm)        |

## Database

- File: `mutumcash.db` in the app's data folder (`app.getPath('userData')`), for example `~/Library/Application Support/MutumCash/` on macOS, `%APPDATA%\MutumCash\` on Windows and `~/.config/MutumCash/` on Linux.
- WAL mode, foreign keys enabled and `busy_timeout` to support more than one process.
- The migrations in `drizzle/` are applied automatically when the app opens.

**To change the schema:** edit `src/core/db/schema.ts`, run `npm run db:generate` and commit the generated SQL in `drizzle/`. Do not edit migrations that have already been released.

> Until stage 2, back up manually with the app **closed** by copying `mutumcash.db` together with the `-wal` and `-shm` files, if they exist.

## Tests

```bash
npm test
```

The services and `invoke` are tested against an in-memory SQLite database (`:memory:`) with the real migrations applied. There are also tests for the contract (every operation has a description and a schema that converts to JSON Schema), for external-write detection, for the money and date utilities, and a check that `src/core/` and `src/shared/` don't import `electron`.

In the renderer, `tests/renderer/` covers `lib/` (formatting and the API hooks, with `window.api` mocked) and components with logic such as `MoneyInput`, using jsdom and Testing Library.

Vitest runs inside Electron (`ELECTRON_RUN_AS_NODE=1`) because `better-sqlite3` is compiled for Electron's ABI and doesn't load in plain Node. The config has two projects, `node` and `renderer`; both run with `npm test`.

**Coverage** (`npm run test:coverage`) must stay at or above 80% for lines, branches, functions and statements. It counts `src/core`, `src/shared`, `src/main` (except the Electron bootstrap in `index.ts` and `paths.ts`) and the tested parts of the renderer; add renderer files to `coverage.include` in `vitest.config.mts` as they get tests.

## CI and git hooks

- **CI** (`.github/workflows/ci.yml`): on every push to `main` and every pull request, runs `npm ci`, typecheck, lint and tests with coverage on Ubuntu.
- **Git hooks** ([simple-git-hooks](https://github.com/toplenboren/simple-git-hooks), installed by `npm install`): `pre-commit` runs oxlint and oxfmt; `pre-push` runs typecheck and tests. To skip them once, set `SKIP_SIMPLE_GIT_HOOKS=1`.
- **Dependabot** (`.github/dependabot.yml`) opens weekly grouped PRs for npm and monthly ones for GitHub Actions.

## Conventions

- Business rules live only in `src/core/services/`; never in IPC handlers or React components.
- Monetary amounts in cents (`amountCents`, `initialBalanceCents`), capped at `MAX_CENTS` (R$ 999.999.999,99).
- Transaction dates as `YYYY-MM-DD` text, without `new Date('YYYY-MM-DD')` (time zone issue).
- Error messages and UI text in Portuguese.
- Before pushing: `npm run verify`.

## License

[MIT](LICENSE) © 2026 Tiago.
