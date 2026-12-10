# MutumCash

**English** | [Português](README.pt-BR.md) | [Español](README.es.md)

A personal finance desktop app that runs **100% locally**, available in **English, Portuguese (Brazil) and Spanish**, with **any currency** (one per installation). Your data lives in a folder you choose on your computer (for example, a local or cloud-synced folder): there is no account, no server and no built-in cloud sync.

## Status

**Stage 3 of 3 complete:** foundation, accounts and transactions, backup and restore, and local AI access via MCP (stdio) and CLI.

| Stage | Scope                                                                             | Status  |
| ----- | --------------------------------------------------------------------------------- | ------- |
| 1     | Foundation, accounts, transactions (income/expense), balances and monthly summary | ✅ Done |
| 2     | Backup and restore (`.zip` with a consistent copy of the database)                | ✅ Done |
| 3     | Operating the app through AI: MCP server (stdio) and CLI                          | ✅ Done |

Credit cards, statements, installments, recurrence, transfers, budgets and tags already have tables in the schema, but no screens or rules yet.

## Features (stages 1–3)

- **Overview:** the month's income, expenses and net result; current balance and projected end-of-month balance; balance per account; recent transactions.
- **Accounts:** create, edit, archive and delete (only when they have no transactions). A negative initial balance is allowed.
- **Transactions:** income and expenses per account, with category, date, notes and a paid flag. Filter by account and navigate by month.
- **Data folder:** choose where your data lives. A start screen lets you create a new data folder, open an existing one, reopen recent folders, or move legacy data into a folder. A local working copy keeps the UI fast while consistent snapshots are published automatically to the folder (with lock and conflict protection when used across computers).
- **File menu & sync status:** native **File** menu (`New Data Folder`, `Open Data Folder`, `Open Recent`, `Reveal in Finder/Explorer`, `Save to Folder Now`, `Close Folder`) and a sidebar status indicator showing when the folder was last saved.
- **First run:** once a folder is opened for the first time, a Welcome screen asks for language, region and currency, then creates the default categories in that language.
- **Settings:** change language, region and currency at any time, and manage backups.
- **Backup & restore:** manual `.zip` backups (**Back up now…**), automatic daily backups per data folder (keeping the newest 10 in a configurable local or external backup folder), and in-session restore with validation, confirmation counts, automatic pre-restore safety backup, and immediate publish to the data folder.
- The screen refreshes on its own when another process writes to the database.
- Light/dark theme following the system. Interface in English, Portuguese (Brazil) or Spanish; amounts formatted for your region in the currency you chose.

## Stack

| Layer   | Technologies                                                                                                                                                                                            |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base    | Electron 45, electron-vite 6, Vite 8, TypeScript 6, electron-builder                                                                                                                                    |
| UI      | React 19, shadcn/ui (Radix) + Tailwind CSS v4, React Router (`HashRouter`), TanStack Query and Table, react-hook-form + zod, Zustand, i18next + react-i18next, date-fns (locales), lucide-react, sonner |
| Data    | SQLite via better-sqlite3 + Drizzle ORM (migrations with drizzle-kit)                                                                                                                                   |
| Quality | Vitest, oxlint, oxfmt                                                                                                                                                                                   |

## Architecture at a glance

```
renderer (React)  ──window.api──▶  preload  ──IPC──▶  main  ──▶  core (plain Node)  ──▶  SQLite
```

- **`src/core/`** is the core: database, services with the business rules, `handlers`, `invoke`, MCP server (`mcp/`) and CLI (`cli.ts`). It never imports `electron`, so that the UI, the MCP server and the CLI are just different channels to the same operations.
- **`src/shared/api.ts`** is the contract: each operation has an English description, a zod input schema and a destructive flag.
- The renderer runs with `contextIsolation`, `sandbox` and without `nodeIntegration`, and only sees the operations in the contract.
- Money is always an **integer number of minor units** (cents for most currencies); balances are always computed with `SUM` in SQL, never stored.

Details and rationale in [ARCHITECTURE.md](docs/ARCHITECTURE.md); how to contribute (including adding a language) in [CONTRIBUTING.md](CONTRIBUTING.md). Designs and plans for each stage in [`docs/superpowers/`](docs/superpowers/).

## Structure

```
src/
  shared/     contract (api.ts), zod schemas, money, dates, errors, i18n + locales/  (no Node, no Electron)
  core/       db/ (schema, client, seed, legacy), folder/ (open, publish, session, manifest, recent),
              mcp/ (server, tools, instructions), services/, agent-lock.ts, cli.ts, handlers.ts, invoke.ts, watch.ts
  main/       window, headless modes (mode.ts, headless.ts), paths, menu, folder controller, backup, theme and IPC registration
  preload/    exposes window.api (invoke, onDataChanged, folder, theme)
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

- **Data folder (user-chosen):** stores the published single-file snapshot `mutumcash.db` (`journal_mode=DELETE`), `mutumcash.json` (manifest with revision and SHA-256), `mutumcash.lock.json` (active-machine heartbeat) and `backups/` (conflict copies).
- **Local working copy:** while a folder is open, the app runs against `folders/<folderId>/work.db` inside Electron's `userData` directory (`~/Library/Application Support/MutumCash/` on macOS, `%APPDATA%\MutumCash\` on Windows, `~/.config/MutumCash/` on Linux) in WAL mode with foreign keys enabled and `busy_timeout`.
- **Publishing:** consistent snapshots are published to the data folder after a 5 s debounce, on **Save to Folder Now** (`Cmd/Ctrl+S`), or when closing/quitting.
- The migrations in `drizzle/` are applied automatically when a folder is opened.

**To change the schema:** edit `src/core/db/schema.ts`, run `npm run db:generate` and commit the generated SQL in `drizzle/`. Do not edit migrations that have already been released.

- **Backups:** stored per data folder under `<backupDir>/<folderId>/` (defaulting to `userData/backups`), separate from the synced data folder. Manage automatic backups, export manual `.zip` backups, or restore directly in **Settings → Backup**.

## Use with local AI

MutumCash ships with a built-in **MCP server (`--mcp`)** over stdio and a **CLI (`--cli`)** backed by the same operation contract as the desktop UI. When an AI client writes to the database while the app is open, the UI refreshes automatically within ~1 second.

Without `--db`, the AI works on the local working copy of the most recently opened data folder. Open MutumCash and choose a data folder at least once first; otherwise `--mcp`/`--cli` exit with an error instead of creating an empty database. While the app is closed, AI writes go to that local working copy and reach the synced data folder the next time the app opens the folder.

### Claude Code

Register the installed app on macOS:

```bash
claude mcp add mutumcash -- /Applications/MutumCash.app/Contents/MacOS/MutumCash --mcp
```

Executable paths on other platforms:

- **Windows:** `%LOCALAPPDATA%\Programs\MutumCash\mutumcash.exe`
- **Linux:** your `.AppImage` path (or `/usr/bin/mutumcash` / `/opt/MutumCash/mutumcash` for `.deb`/`.rpm` installs)

> **Known limitation (Windows):** `mutumcash.exe` is built as a GUI application, not a console one. The headless modes have not been verified on Windows yet; in particular, `--cli` output may not appear when run from `cmd` or PowerShell, and stdio behaviour with MCP clients is untested.

### Other MCP clients (generic JSON config)

```json
{
  "command": "<executable>",
  "args": ["--mcp"]
}
```

Pass `--db <path>` in `args` to target a specific SQLite file instead of the most recently opened data folder's working database.

### CLI

List every available operation or invoke one with JSON arguments:

```bash
/Applications/MutumCash.app/Contents/MacOS/MutumCash --cli --list
/Applications/MutumCash.app/Contents/MacOS/MutumCash --cli summary.month '{"month":"2026-12"}'
```

> **Note:** Restoring a backup in the desktop app is blocked while an AI client (`--mcp` or `--cli`) is connected to the same database. Close or disconnect the AI client before restoring. Likewise, `--mcp`/`--cli` refuse to start while a restore is in progress or was interrupted; open the app to finish it.

### Development

Build the app first and point your MCP client directly at the Electron binary (there is intentionally no `npm run mcp:dev` script, because `npm run` prints its own header to `stdout` and would corrupt the MCP stdio protocol):

```bash
npm run build
mkdir -p .dev-data
claude mcp add mutumcash-dev -- <repo>/node_modules/.bin/electron <repo> --mcp --db <repo>/.dev-data/mcp.db
```

As with `npm run dev`, `ELECTRON_RUN_AS_NODE` must **not** be set in the environment that launches this command (for example, a VS Code integrated terminal); otherwise Electron runs as plain Node and the app cannot start. Run `unset ELECTRON_RUN_AS_NODE` first.

## Tests

```bash
npm test
```

The services and `invoke` are tested against an in-memory SQLite database (`:memory:`) with the real migrations applied. There are also tests for the contract (every operation has a description and a schema that converts to JSON Schema), for external-write detection, for the money and date utilities, a guard that every locale has exactly the keys of `en.json`, a guard against hard-coded UI text, and a check that `src/core/` and `src/shared/` don't import `electron`.

In the renderer, `tests/renderer/` covers `lib/` (formatting and the API hooks, with `window.api` mocked) and components with logic such as `MoneyInput`, using jsdom and Testing Library.

Vitest runs inside Electron (`ELECTRON_RUN_AS_NODE=1`) because `better-sqlite3` is compiled for Electron's ABI and doesn't load in plain Node. The config has two projects, `node` and `renderer`; both run with `npm test`.

**Coverage** (`npm run test:coverage`) must stay at or above 80% for lines, branches, functions and statements. It counts `src/core`, `src/shared`, `src/main` (except the Electron bootstrap in `index.ts` and `paths.ts`) and the tested parts of the renderer; add renderer files to `coverage.include` in `vitest.config.mts` as they get tests.

## CI and git hooks

- **CI** (`.github/workflows/ci.yml`): on every push to `main` and every pull request, runs `npm ci`, typecheck, lint and tests with coverage on Ubuntu.
- **Git hooks** ([simple-git-hooks](https://github.com/toplenboren/simple-git-hooks), installed by `npm install`): `pre-commit` runs oxlint and oxfmt; `pre-push` runs typecheck and tests. To skip them once, set `SKIP_SIMPLE_GIT_HOOKS=1`.
- **Dependabot** (`.github/dependabot.yml`) opens weekly grouped PRs for npm and monthly ones for GitHub Actions.

## Conventions

- Business rules live only in `src/core/services/`; never in IPC handlers or React components.
- Monetary amounts in minor units (`amountMinor`, `initialBalanceMinor`), capped at `MAX_MINOR`. The SQL columns keep their legacy `*_cents` names.
- Transaction dates as `YYYY-MM-DD` text, without `new Date('YYYY-MM-DD')` (time zone issue).
- No hard-coded UI text: every string goes through i18n (`src/shared/locales/*.json`); core errors carry a translation key.
- Before pushing: `npm run verify`. Hooks and CI (`.github/workflows/ci.yml`) enforce it.

## License

[MIT](LICENSE) © 2026 Tiago.
