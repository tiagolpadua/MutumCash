# Architecture — MutumCash

A personal finance desktop app that runs 100% locally, built with Electron. It is available in English, Portuguese (Brazil) and Spanish, with one currency per installation.

## 1. Base: Electron + electron-vite + React (no Next.js)

Next.js does not fit here:

- It is built around a server (SSR, API routes, server actions), none of which is useful in Electron.
- The app loads static files, and the "server" role is already played by Electron's **main** process.
- It would need `output: export` or an embedded Node server: all the weight of the framework with no gain.

**Chosen stack:**

- **Build and dev:** [electron-vite](https://electron-vite.org), with HMR and separate builds for main, preload and renderer.
- **Packaging:** **electron-builder** (dmg/zip on macOS, nsis on Windows, AppImage/deb/rpm on Linux), configured in `electron-builder.yml`, including the security fuses.
- **Renderer:** single-page app with **React 19 + TypeScript**.
- **Routing:** **React Router** with `HashRouter`, because normal browser history does not work with `file://`.

## 2. UI libraries (renderer)

| Role                 | Choice                                                      | Notes                                                                                       |
| -------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Components           | **shadcn/ui** (Radix + Tailwind)                            | Component code lives in the project and can be freely customized.                           |
| Styling              | **Tailwind CSS v4** (`@tailwindcss/vite`)                   |                                                                                             |
| Tables               | **TanStack Table**                                          | TanStack Virtual can be added for very long lists.                                          |
| Forms                | **react-hook-form** + **zod**                               | The same zod schemas validate in the core (see section 4).                                  |
| Data from main       | **TanStack Query**                                          | Caching, invalidation after each change and loading states. Works over IPC instead of HTTP. |
| UI state             | **Zustand**                                                 | Selected month, filters, theme.                                                             |
| Internationalization | **i18next** + **react-i18next**                             | See section 8.                                                                              |
| Dates                | **date-fns** with a locale per language                     | The locale mapping is `dateFnsLocale` in `src/renderer/src/lib/format.ts`.                  |
| Money                | Integer **minor units**, formatted with `Intl.NumberFormat` | Never use `float` for money.                                                                |
| Icons                | **lucide-react**                                            | The shadcn default.                                                                         |

## 3. Persistence: local SQLite

SQLite keeps everything in a single file, supports transactions (important for transfers and installments), runs report queries in SQL, and backing up is just copying the file.

- **Driver: better-sqlite3.** Synchronous, very fast and mature.
  - Being a native module, it must be rebuilt for Electron. `postinstall` already runs `electron-builder install-app-deps`.
  - When packaging, the module goes in `asarUnpack` in `electron-builder.yml`.
- **ORM: Drizzle ORM + drizzle-kit.** The schema is TypeScript, queries are typed and migrations are generated as SQL.
  - Migrations run at startup with `migrate(db, { migrationsFolder })`.
  - The migrations folder ships in the final package (via electron-builder `extraResources`).
- **Data folder & local working copy:** users choose any directory as their data folder, which holds the published single-file snapshot (`mutumcash.db`, `journal_mode=DELETE`), manifest (`mutumcash.json`), lock (`mutumcash.lock.json`) and `backups/`. While open, the app runs against a local working copy at `app.getPath('userData')/folders/<folderId>/work.db` with `PRAGMA journal_mode=WAL` and `PRAGMA foreign_keys=ON`.
- **Backup and restore:** consistent `.zip` backups (`manifest.json` + `VACUUM INTO` copy of `mutumcash.db`) with automatic daily rotation and in-session restore (see below).

### Data folder: publish and reconcile

SQLite WAL mode uses three files (`.db`, `-wal`, `-shm`) and expects local storage, so it must not run directly inside a cloud-synced folder. Separating the local WAL cache from published folder snapshots keeps the UI fast while ensuring the data folder only ever receives complete, atomic files.

- **Opening & reconciliation (`src/core/folder/open.ts`):** `openFolder` validates `mutumcash.json`, checks `mutumcash.lock.json` (60 s heartbeat, 15 min stale threshold) and asks before opening if another machine has a fresh lock, verifies `mutumcash.db` SHA-256 against the manifest (aborting as "still syncing" on mismatch), and reconciles `work.db` using `state.json` (`baseRevision`, `baseSha256`). Newer folder revisions replace an unchanged local copy, unpushed local changes trigger an immediate publish, and any divergence or conflict prompts the user (`useFolder` / `keepMine` / `cancel`) and saves the losing database under `backups/`.
- **Publishing (`src/core/folder/publish.ts`, `src/core/folder/session.ts`):** `FolderSession` triggers `publish` after a 5 s write debounce, on **Save to Folder Now** (`Cmd/Ctrl+S`), and on folder close or app quit. `publish` snapshots `work.db` with `db.backup()` (`journal_mode=DELETE`), skips if the SHA-256 matches `baseSha256`, detects conflicts if the folder's `mutumcash.json` moved past `baseRevision`, atomically replaces `mutumcash.db` and `mutumcash.json` (`revision + 1`), and updates `state.json`. Failed writes leave data safe in `work.db` and retry with exponential backoff.

See [docs/superpowers/specs/archived/2026-12-08-data-folder-design.md](superpowers/specs/archived/2026-12-08-data-folder-design.md) for the full folder layout, reconciliation table and design rationale.

### Backup and restore

Backups are stored separately from the synced data folder so that a deleted or corrupted folder cannot take its backups with it.

- **Zip format (`src/core/backup/`):** each backup is a `.zip` (built with `fflate`) containing exactly two entries: `manifest.json` (`format: 'mutumcash-backup'`, `formatVersion: 1`, `appVersion`, `schemaVersion`, `createdAt`, `kind`, `folderId`, `folderName`) and `mutumcash.db` (created synchronously via `VACUUM INTO ?`). Any extra or oversized entry is refused on inspection; backups from a newer `formatVersion` or `schemaVersion` are rejected, while older schemas are migrated during restore.
- **Per-install backup directory (`<backupDir>/<folderId>/`):** defaults to `userData/backups` and can be changed in Settings (stored per machine in `userData/backup-config.json`, never in the database). Automatic daily backups (`mutumcash-auto-*.zip`) run at startup and hourly for the open folder, keeping the newest 10 per folder while leaving manual (`mutumcash-backup-*.zip`) and safety (`mutumcash-pre-restore-*.zip`) backups untouched.
- **In-session restore and publish (`FolderSession.restore`, `src/main/backup.ts`):** restoring inspects and validates the zip into a temporary directory, asks the user to confirm with account/transaction counts (warning if the backup came from another folder), writes a `pre-restore` safety backup first, runs migrations on the incoming copy before touching `work.db`, swaps `work.db` in place inside the open `FolderSession` with rollback on error (and crash recovery in `openFolder`), notifies the renderer, and publishes the restored database as `revision + 1` to the data folder.
- **AI boundary:** `backup.create` and `backup.list` are contract operations in `src/shared/api.ts` (using a `HandlerContext` injected by main/CLI/MCP). Restore, Save As, and backup configuration (`backupDir`, `autoBackup`) live exclusively on main-only IPC channels (`window.api.backup.*`) and are never exposed in the contract, so AI tools cannot restore data or disable/redirect automatic backups.

## 4. Process split

```
┌──────────── renderer (React) ────────────┐
│ UI · TanStack Query · Zustand · i18n     │
│ window.api.invoke('transactions.list', …)│
│ window.api.onDataChanged(cb)             │
└───────────────┬──────────────────────────┘
                │ contextBridge (preload, sandboxed)
                │ one IPC channel per operation: api:<name>
┌───────────────▼──────────── main ────────┐
│ ipc.ts: ipcMain.handle → invoke()        │
│ watch: notifies the renderer             │
│        (data:changed)                    │
└───────────────┬──────────────────────────┘
                │ function call (no Electron)
┌───────────────▼──────────── core ────────┐
│ invoke → validate (zod) → handlers →     │
│ services (rules) → Drizzle →             │
│ better-sqlite3                           │
└──────────────────────────────────────────┘
```

- **`src/core/` is the core: Node only, and it never imports `electron`** (a test enforces this). It contains the database (`db/`), data folder lifecycle (`folder/`), MCP server (`mcp/`), CLI (`cli.ts`), agent lock (`agent-lock.ts`), `services/`, `handlers`, `invoke` and `watch`. Main injects paths, manages the active `FolderSession` via `FolderController` (`src/main/folder-controller.ts`) and native File menu (`src/main/menu.ts`), and wires the core to IPC (returning `NO_FOLDER` when no folder is open).
- **The contract lives in `src/shared/api.ts`:** each operation has a name (`accounts.list`, `transactions.create`, `settings.get`...), a zod input schema, an **English description**, a `readOnly` flag and a `destructive` flag. Input and output types are derived from it (`OpInput`, `OpOutput`).
- **Headless MCP and CLI channels:** `src/main/mode.ts` (`parseMode`) inspects `process.argv` at startup for `--mcp` or `--cli` (with optional `--db <path>`). In headless mode, `src/main/index.ts` redirects `console.log` to `stderr`, hides the macOS dock icon, skips creating windows/IPC/watchers/auto-backup, and delegates to `src/main/headless.ts` (`runHeadless`):
  - **MCP (`--mcp`):** `src/core/mcp/` (`createMcpServer`, `tools.ts`, `instructions.ts`) exposes every contract operation over `StdioServerTransport`, mapping descriptions, JSON Schemas, `readOnlyHint` and `destructiveHint` directly from `src/shared/api.ts`.
  - **CLI (`--cli`):** `src/core/cli.ts` (`runCli`) runs a single operation (`<op> [json]`) or `--list` through `invoke(db, name, input, ctx)` and prints one JSON line to `stdout`.
  - **Agent locks (`src/core/agent-lock.ts`):** while a headless process is open, `acquireAgentLock(dbPath)` writes `<dbPath>.agents/<pid>.lock` (removed on clean exit or `SIGTERM`/`SIGINT`). `BackupController.restore` checks `liveAgentLocks` (pruning stale PIDs) and refuses to restore while an AI client is connected.
- `invoke` always returns a `Result` (`{ ok: true, data }` or `{ ok: false, error }`); nothing is thrown across IPC. See section 8 for the error shape.
- **External-write detection:** `watch` polls `PRAGMA data_version` every second; the value only changes when **another connection** writes to the same file. Main then sends `data:changed` and notifies `FolderSession`, so the renderer invalidates the TanStack Query cache and a write made by a CLI or MCP shows up and gets published without a restart.
- **The renderer never touches the database.** `contextIsolation: true`, `nodeIntegration: false` and `sandbox: true`. The preload is therefore **bundled into a single file** by electron-vite (`externalizeDeps: false`), since a sandboxed preload cannot `require` arbitrary modules.
- The **preload** exposes `invoke` and `onDataChanged` (typed from `src/shared/`), plus GUI-only `folder`, `backup` and `theme` bridges.

## 5. Data model

- `settings`: key/value table with `language`, `region` and `currency` rows (see section 8). The number of minor digits is derived from the currency when read, not stored.
- `accounts`: checking, savings, wallet; with an initial balance.
- `credit_cards`: closing day and due day.
- `invoices`: statement per card and month.
- `categories`: hierarchical (parent/child), income or expense; `seed_key` is set on default categories.
- `transactions`: amount in minor units, date, `paid`, `account_id` **or** `invoice_id`, `category_id`, `installment_group_id`, `installment_n/total`, `recurrence_id`.
- `transfers`: two linked transactions, written in a single SQL transaction.
- `recurrences`: repeat rule; occurrences are generated on demand.
- `budgets`: limit per category and month.
- `tags` + `transaction_tags`.

**Money columns keep their legacy SQL names** (`amount_cents`, `initial_balance_cents`, `limit_cents`) to avoid a migration; in TypeScript they are `*Minor` (`amountMinor`, `initialBalanceMinor`, `limitMinor`). They hold minor units of the installation's currency (cents for most currencies; 0 or 3 digits for others). Balances are computed with SQL (`SUM`) rather than stored.

## 6. Tooling

- **Vitest** for services (in-memory SQLite) and renderer components.
- **oxlint** and **oxfmt** for lint and formatting (`npm run lint`, `npm run lint:fix`).
- `npm run verify` = typecheck + lint + coverage (>= 80%). CI (`.github/workflows/ci.yml`) and git hooks run the same kind of checks.

## 7. Folder structure

```
src/
  shared/      api.ts (contract), errors.ts, money.ts, dates.ts, regions.ts,
               folder.ts, theme.ts, i18n.ts, locales/ (en, pt-BR, es), schemas/ (zod)
  core/        plain Node, no electron
    db/        schema.ts, client.ts (openDb + migrate), seed.ts (categories), legacy.ts
    backup/    create.ts, inspect.ts, auto.ts, config.ts, folder.ts, names.ts
    folder/    create.ts, open.ts, publish.ts, session.ts, manifest.ts,
               recent.ts, machine.ts, state.ts, snapshot.ts, import-legacy.ts,
               fsutil.ts, constants.ts, types.ts
    mcp/       server.ts, tools.ts, instructions.ts
    services/  accounts, categories, transactions, summary, settings, backup
    agent-lock.ts, cli.ts, context.ts, handlers.ts, invoke.ts, watch.ts, i18n.ts
  main/        index.ts, mode.ts, headless.ts, ipc.ts, paths.ts, folder-controller.ts, backup.ts, menu.ts, i18n.ts, theme.ts
  preload/     index.ts, index.d.ts
  renderer/    index.html
    src/       main.tsx, App.tsx, routes/ (start, welcome, settings, accounts,
               transactions, overview), components/ (ui/ = shadcn, BackupSection,
               BackupNotices, FolderGate, FolderStatus, StartupGate, ThemeToggle, ...),
               hooks/, stores/, lib/ (api, backup, folder, format, i18n, settings)
drizzle/       SQL migrations generated by drizzle-kit
tests/         core/, main/, shared/, renderer/, helpers/ (Vitest)
```

Aliases: `@shared/*` (everywhere), `@core/*` (main and tests) and `@renderer/*` (renderer). The renderer never imports `@core`.

In the final package, `better-sqlite3` sits in `app.asar.unpacked` (`asarUnpack`) and `drizzle/` goes to `Resources/drizzle` (`extraResources`). `src/`, `tests/`, `docs/` and `.superpowers/` are left out of `app.asar`.

## 8. Internationalization

Languages: `en`, `pt-BR`, `es`. English is the fallback and the source of truth.

- **Locale files:** `src/shared/locales/{en,pt-BR,es}.json`, with i18next `{{param}}` interpolation. `src/shared/i18n.ts` exports `SUPPORTED_LANGUAGES` (the single list: the `Language` type, the settings zod schema and the language picker derive from it), `resources` (typed `Record<Language, …>`), `createI18n(language)` (an independent i18next instance, usable from core and tests), `matchLanguage` (maps system locales to a supported language by language prefix, defaulting to English) and `formattingLocale`.
- **Renderer runtime:** `src/renderer/src/lib/i18n.ts` creates the react-i18next instance and `setLanguage`; `lib/settings.tsx` provides the stored settings and drives the language.
- **Errors carry keys, not text.** Core code throws `AppError(code, key, params)`; `invoke` returns `{ code, key, params, message }`, where `message` is the English rendering (for logs, MCP and CLI). The UI translates `key` with `params` and falls back to `message`. Zod issues map to `validation.*` keys (for example `validation.invalidField` with a `field` param). A test checks that every key used by `src/core` exists in `en.json`.
- **Settings:** the `settings` table is key/value, with `language`, `region` and `currency` rows; `minorDigits` is derived from the currency at read time. Contract operations: `settings.get` (returns `null` before the first run), `settings.initialize` (first run only; a second call fails with `CONFLICT`; seeds the default categories in the chosen language) and `settings.update`. The renderer shows the **Welcome** screen while `settings.get` is `null` and a **Settings** screen afterwards.
- **Formatting locale:** `formattingLocale(language, region)` is the language subtag plus the region, for example `pt-BR` + `PT` gives `pt-PT` and `es` + `MX` gives `es-MX`. Numbers, currency and dates use `Intl` with that locale; date-fns uses the locale picked by `dateFnsLocale`.
- **Currency:** one per installation, with its number of minor digits (0, 2 or 3). When accounts already exist, changing the currency requires `confirmRelabel: true` (amounts are **not** converted, only the label changes; otherwise `errors.currencyRelabelNeedsConfirmation`), and it is refused with `errors.currencyChangeBlocked` if the number of minor digits would change. With no accounts, any change is allowed.
- **Default categories:** seeded with a stable `seed_key` and named from `categories.<seed_key>` in the active language. When listing, the core translates the names of rows that have a `seed_key`, so changing the language renames them; user-created categories (null `seed_key`) keep their stored name. Databases that predate settings are upgraded when opened as `pt-BR`/`BR`/`BRL`, with `seed_key` backfilled; opening an empty database seeds nothing.
- **Guards:** tests assert that each locale has exactly the keys of `en.json` with no empty values, and a scan of `src/renderer/src/**/*.tsx` (excluding `components/ui/`) rejects hard-coded JSX text and literal `aria-label`/`placeholder`/`title` attributes.

To add a language, see [CONTRIBUTING.md](CONTRIBUTING.md).

## Summary

electron-vite + electron-builder as the base. In the renderer: React 19, shadcn/ui + Tailwind, TanStack Query/Table, React Router, react-hook-form + zod, and i18next. A Node core (`src/core/`) with services, folder lifecycle and **SQLite via better-sqlite3 + Drizzle** stored in a user-chosen data folder (with a local WAL working copy in `userData`), exposed through a single contract (`src/shared/api.ts`) that the renderer reaches over typed IPC through the preload, and that other channels (MCP, CLI) can reuse.
