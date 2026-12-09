# Backup and Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Manual and automatic single-file `.zip` backups of the MutumCash database, plus a safe restore that swaps the database on relaunch.

**Architecture:** Every backup step lives in Node-only modules under `src/core/backup/`: building and checking zips, listing and rotating the folder, staging and applying a restore, and the auto-backup timer. The contract gains `backup.create` and `backup.list`, which receive a `HandlerContext` injected by main. Everything else is main-only IPC (`backup:*`) that the AI can't reach: restore, dialogs, and the per-install `backup-config.json`. Restore validates in a temp folder, writes a safety backup, stages the file and relaunches. Startup swaps the file before `openDb` and rolls back if opening fails.

**Tech Stack:** Electron 45, better-sqlite3 (`VACUUM INTO`), drizzle migrations, `fflate` (`zipSync`/`unzipSync`), zod 4, i18next, React 19 + TanStack Query, Vitest under Electron.

**Spec:** `docs/superpowers/specs/2026-12-08-backup-restore-design.md`

## Global Constraints

- **Start only after `feat/i18n` is merged into `main`, including its Settings screen (i18n plan Task 6).** Branch from that `main`. Use its `AppError(code, key, params)`, `Result` with `{ code, key, params, message }`, locale files and `routes/settings.tsx`.
- `src/core` and `src/shared` never import `electron`. `src/shared` has no Node imports. Both are enforced by `tests/core/no-electron.test.ts`.
- Handlers stay **synchronous**. `invoke` never throws.
- Every new `AppError` key exists in `en.json`, `pt-BR.json` and `es.json` (the `error-keys` and `locales` tests enforce this). No hard-coded UI text.
- Contract descriptions are in English.
- Zip name: `mutumcash-backup-YYYY-MM-DD-HHmm.zip` (manual), `mutumcash-auto-…zip`, `mutumcash-pre-restore-…zip`, local time. Collisions get `-2`, `-3`…
- Zip contents for `formatVersion: 1`: exactly `manifest.json` and `mutumcash.db`.
- Manifest: `{ format: 'mutumcash-backup', formatVersion: 1, appVersion, schemaVersion, createdAt (ISO), kind }`.
- Auto backups: at most one per 24 h, checked at start and every hour, newest **10** `auto` kept. `pre-restore` and manual files are never deleted.
- Default backup folder: `userData/backups`. Preferences go in `userData/backup-config.json` (`{ backupDir: string | null, autoBackup: boolean }`, default `{ null, true }`), never in the DB and never in the contract.
- Quality gate: `npm run verify` (typecheck + `oxlint --deny-warnings` + oxfmt + coverage ≥ 80 %). Add tested renderer files to `coverage.include` in `vitest.config.mts`.

## Review Focus

1. **A folder path with an apostrophe or unicode** (e.g. `/Users/x/Tiago's Mac/Backups`, iCloud's `com~apple~CloudDocs`): backup must work. `VACUUM INTO` takes the path as a **bound parameter**, never interpolated. Test in Task 2.
2. **A valid SQLite file that isn't a MutumCash database** (no `__drizzle_migrations`, or missing `accounts`) zipped with a valid manifest: refused as `errors.backupInvalid` at inspection, not after the swap. Test in Task 2.
3. **A write failure while creating a backup** (target folder vanished, permission denied): an `AppError` is returned, and no `*.tmp` or temp db file is left behind. Test in Task 2.
4. **Newest auto backup dated in the future** (clock moved back, folder copied from another machine): it counts as stale, and a new auto backup is made. Test in Task 4.
5. **A stale inspection token** (user inspects A, then inspects B, then confirms A): only the latest token can be restored. Older tokens are refused and their temp folders removed. Test in Task 6.

---

### Task 1: Backup names, shared types, folder listing/rotation, per-install config

**Files:**

- Create: `src/shared/schemas/backup.ts`, `src/core/backup/names.ts`, `src/core/backup/folder.ts`, `src/core/backup/config.ts`
- Modify: `src/shared/locales/{en,pt-BR,es}.json` (`errors.backupDirMissing`, `errors.backupDirInvalid`)
- Test: `tests/core/backup-folder.test.ts`

**Interfaces:**

- Produces (`src/shared/schemas/backup.ts`):
  - `type BackupKind = 'manual' | 'auto' | 'pre-restore'`
  - `backupManifestSchema` (zod, `format: z.literal('mutumcash-backup')`, `formatVersion: z.number().int().positive()`, `appVersion: z.string()`, `schemaVersion: z.number().int().nonnegative()`, `createdAt: z.iso.datetime()`, `kind`) and `type BackupManifest`
  - `const BACKUP_FORMAT_VERSION = 1`
  - `interface BackupEntry { fileName: string; path: string; kind: BackupKind; createdAt: string; sizeBytes: number }`
  - `interface BackupResult { path: string; createdAt: string; sizeBytes: number }`
  - `interface BackupList { dir: string; isDefaultDir: boolean; backups: BackupEntry[] }`
- Produces (`src/core/backup/names.ts`):
  - `backupFileName(kind: BackupKind, at: Date): string`
  - `parseBackupFileName(name: string): { kind: BackupKind; createdAt: Date } | null`
  - `uniqueBackupPath(dir: string, fileName: string): string` returns the first free `name.zip`, `name-2.zip`, …
- Produces (`src/core/backup/folder.ts`):
  - `listBackups(dir: string): BackupEntry[]`: newest first. Throws `AppError('NOT_FOUND', 'errors.backupDirMissing', { dir })`.
  - `rotateBackups(dir: string, keepAuto = 10): string[]`: returns the deleted paths.
  - `validateBackupDir(dir: string): void`: absolute path, existing directory, writable (`fs.accessSync(W_OK)`). Otherwise throws `AppError('VALIDATION', 'errors.backupDirInvalid', { dir })`.
- Produces (`src/core/backup/config.ts`):
  - `interface BackupConfig { backupDir: string | null; autoBackup: boolean }`
  - `readBackupConfig(file: string): BackupConfig`: a missing or corrupt file gives `{ backupDir: null, autoBackup: true }`.
  - `writeBackupConfig(file: string, cfg: BackupConfig): void`: validates `backupDir` with `validateBackupDir` when it isn't null. Writes atomically (tmp + rename).

- [ ] **Step 1: Write the failing tests** in `tests/core/backup-folder.test.ts`, using `mkdtempSync(join(tmpdir(), 'mc-'))`:
  - `backupFileName('auto', new Date(2026, 11, 8, 9, 5))` → `'mutumcash-auto-2026-12-08-0905.zip'`. Manual → `'mutumcash-backup-…'`. Pre-restore → `'mutumcash-pre-restore-…'`.
  - `parseBackupFileName('mutumcash-pre-restore-2026-12-08-0905-2.zip')` → kind `pre-restore`, local 2026-12-08 09:05. `parseBackupFileName('notes.zip')` → `null`.
  - `uniqueBackupPath`: with `a.zip` present, returns `a-2.zip`. With `a.zip` and `a-2.zip` present, returns `a-3.zip`.
  - `listBackups`: with 3 backup files of different kinds plus `notes.txt`, returns 3 entries newest first with the right `kind` and `sizeBytes`. On a missing dir, throws `AppError` with key `errors.backupDirMissing`.
  - `rotateBackups`: with 12 auto, 7 pre-restore, 2 manual and `other.zip`, it deletes exactly the 2 oldest auto files and leaves the rest.
  - `validateBackupDir`: refuses a relative path, a file and a missing path with key `errors.backupDirInvalid`. Accepts a temp dir.
  - `readBackupConfig`: a missing file and a file containing `{` both give the defaults. `writeBackupConfig` round-trips, refuses an invalid `backupDir`, and accepts `null`.
- [ ] **Step 2: Run** `npm test -- tests/core/backup-folder.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the four modules and add the two error keys in all three locale files (`backupDirMissing`: "The backup folder {{dir}} is not available", `backupDirInvalid`: "{{dir}} is not a folder MutumCash can write to"; translate for pt-BR and es).
- [ ] **Step 4: Run** `npm test`. Expected: PASS, including the `locales` and `error-keys` tests.
- [ ] **Step 5: Commit** `feat(core): backup names, folder listing/rotation and per-install config`

---

### Task 2: Create and inspect backups

**Files:**

- Create: `src/core/backup/create.ts`, `src/core/backup/inspect.ts`, `src/core/backup/schema-version.ts`
- Modify: `package.json` (`npm i fflate`), locale files (`errors.backupInvalid`, `errors.backupNewerSchema`, `errors.backupNewerFormat`, `errors.backupWriteFailed`)
- Test: `tests/core/backup-create-inspect.test.ts`

**Interfaces:**

- Consumes: Task 1 types, `backupManifestSchema`, `BACKUP_FORMAT_VERSION`
- Produces:
  - `schemaVersionOf(db: Db): number`: `SELECT count(*) FROM __drizzle_migrations`.
  - `readAppSchemaVersion(migrationsFolder: string): number`: `entries.length` of `meta/_journal.json`.
  - `createBackup(db: Db, opts: { outPath: string; kind: BackupKind; appVersion: string; now: Date }): BackupResult`
  - `interface BackupInspection { manifest: BackupManifest; extractedDbPath: string; counts: { accounts: number; transactions: number } }`
  - `inspectBackup(zipPath: string, opts: { workDir: string; appSchemaVersion: number }): BackupInspection`
  - `const MAX_DB_ENTRY_BYTES = 2 * 1024 ** 3`, `const MAX_MANIFEST_BYTES = 64 * 1024`

- [ ] **Step 1: Write the failing tests:**
  - Round trip: create a test db (`createTestDb()`) with 1 account and 2 transactions, then call `createBackup` into a temp dir. The file exists. `unzipSync` gives exactly `['manifest.json', 'mutumcash.db']`. The manifest parses, has `kind: 'manual'` and has `schemaVersion === schemaVersionOf(db)`. `inspectBackup` returns `counts: { accounts: 1, transactions: 2 }`, and the extracted db is under `workDir`.
  - Consistency: open a second connection to a file-backed db, `BEGIN IMMEDIATE`, insert, keep it uncommitted, then `createBackup` from the first connection. It succeeds and the backup doesn't contain the uncommitted row.
  - Path with apostrophe and unicode: `outPath` inside a folder named `Tiago's ção` works.
  - Write failure: `outPath` in a folder that doesn't exist → `AppError` key `errors.backupWriteFailed`. Afterwards the parent temp dir has no `*.tmp` or `*.db.tmp` files.
  - `inspectBackup` refuses each of the following with the given key:
    - a text file renamed `.zip` → `backupInvalid`
    - a zip without a manifest → `backupInvalid`
    - a manifest with `format: 'x'` → `backupInvalid`
    - `formatVersion: 2` → `backupNewerFormat` (`CONFLICT`)
    - an extra entry `photos/a.jpg` → `backupInvalid`
    - a db with bytes overwritten in the middle (integrity fails or the db won't open) → `backupInvalid`
    - a plain SQLite db with one unrelated table → `backupInvalid`
    - `appSchemaVersion` = real version − 1 → `backupNewerSchema` (`CONFLICT`)
  - `readAppSchemaVersion('drizzle')` equals the journal entry count.
- [ ] **Step 2: Run** `npm test -- tests/core/backup-create-inspect.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `createBackup`:
    1. `db.$client.prepare('VACUUM INTO ?').run(tmpDb)`, with `tmpDb = outPath + '.db.tmp'`.
    2. `zipSync({ 'manifest.json': strToU8(json), 'mutumcash.db': bytes })`.
    3. Write to `outPath + '.tmp'`, then `renameSync`.
    4. `finally`: remove both temp files.
    5. Wrap fs errors as `AppError('INTERNAL', 'errors.backupWriteFailed', { path })`.
  - `inspectBackup`:
    1. `unzipSync(bytes, { filter })` reads only the two allowed names within the size caps. Any other name or an oversize entry → `backupInvalid`, checked from the filter's `{ name, originalSize }` before inflating.
    2. Write the db to `workDir/mutumcash.db`.
    3. Open it with `new Database(path, { readonly: true, fileMustExist: true })`. Check `integrity_check` = `'ok'`, that `__drizzle_migrations`, `accounts` and `transactions` exist, and the schema-version comparison. Always close it.
  - Add the four error keys in the three locales.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): create and inspect zip backups`

---

### Task 3: Stage and apply a pending restore

**Files:**

- Create: `src/core/backup/restore.ts`
- Test: `tests/core/backup-restore.test.ts`

**Interfaces:**

- Produces:
  - `interface PendingRestoreInfo { sourceFileName: string; createdAt: string }`
  - `stagePendingRestore(extractedDbPath: string, pendingDir: string, info: PendingRestoreInfo): void`: copies to `pendingDir/mutumcash.db`, then writes `pendingDir/pending.json` **last**.
  - `interface PendingRestoreHandle { info: PendingRestoreInfo; commit(): void; rollback(): void }`
  - `applyPendingRestore(dbPath: string, pendingDir: string): PendingRestoreHandle | null`

- [ ] **Step 1: Write the failing tests** (temp dirs, real sqlite files):
  - No `pending.json` → returns `null` and touches nothing, even if `pendingDir/mutumcash.db` exists (a stage that never completed).
  - Swap: the current db has account "Old", the staged db has account "New" and there are stray `-wal`/`-shm` files. After `applyPendingRestore`, `openDb(dbPath)` sees "New", and `dbPath.before-restore` exists. `commit()` removes `*.before-restore`, `pending.json` and the pending db.
  - `rollback()` after the swap: `dbPath`, `-wal` and `-shm` are back to the originals byte for byte, and `pendingDir` is empty.
  - Crash resume: simulate a crash after step 1 (`*.before-restore` exists, pending db already moved, marker still there). Calling `applyPendingRestore` again returns a handle without throwing, and `rollback()` still restores "Old".
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.**
  1. If `dbPath.before-restore` doesn't exist yet, rename `dbPath` and any `-wal`/`-shm` to `*.before-restore`.
  2. If the pending db exists, rename it to `dbPath`.
  3. Return a handle that reads `info` from the marker.
  - `rollback`: delete the current `dbPath` and its `-wal`/`-shm`, rename the `.before-restore` files back, and clear `pendingDir`.
  - `commit`: delete the `.before-restore` files and clear `pendingDir`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): stage and apply pending restore with rollback`

---

### Task 4: Automatic backup scheduler

**Files:**

- Create: `src/core/backup/auto.ts`
- Test: `tests/core/backup-auto.test.ts`

**Interfaces:**

- Consumes: `createBackup`, `listBackups`, `rotateBackups`, `uniqueBackupPath`, `backupFileName` (Tasks 1–2); `getSettings` (i18n)
- Produces:
  - `type AutoBackupResult = { ok: true; path: string; at: string } | { ok: false; key: string; params: Record<string, string | number>; at: string }`
  - `runAutoBackupOnce(opts: AutoBackupOptions): AutoBackupResult | null`: `null` means nothing was due or the app isn't onboarded.
  - `startAutoBackup(opts: AutoBackupOptions & { intervalMs?: number; onResult: (r: AutoBackupResult) => void }): () => void`: runs once immediately, then every `intervalMs` (default `3_600_000`). Returns `stop`.
  - `interface AutoBackupOptions { db: Db; getDir: () => string; appVersion: string; now: () => Date }`

- [ ] **Step 1: Write the failing tests** (`vi.useFakeTimers()`, injected `now`):
  - Not onboarded (`createEmptyDb()`) → `runAutoBackupOnce` returns `null` and writes nothing.
  - Empty folder → creates one `auto` file and returns `ok: true`.
  - The newest auto is 23 h old → `null`. 25 h old → a new file.
  - The newest auto is dated 2 days **in the future** → a new file is created.
  - 10 existing autos older than 24 h → after the run there are still 10 autos and the oldest is gone.
  - A missing folder → `{ ok: false, key: 'errors.backupDirMissing' }`.
  - `getDir` throwing a plain `Error` → `{ ok: false, key: 'errors.unexpected' }`, and the timer keeps running: advancing 1 h calls `onResult` again.
  - `startAutoBackup` calls `onResult` on start and then hourly when a backup is due. `stop()` stops it.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** A backup is due when there is no auto entry, or `now - newest.createdAt >= 24h`, or `newest.createdAt > now`. Catch everything inside the tick: `AppError` keeps its key, anything else becomes `errors.unexpected`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): automatic daily backup scheduler`

---

### Task 5: Contract operations `backup.create` and `backup.list` with handler context

**Files:**

- Create: `src/core/context.ts`, `src/core/services/backup.ts`
- Modify: `src/core/handlers.ts`, `src/core/invoke.ts`, `src/main/ipc.ts`, `src/shared/api.ts`
- Test: `tests/core/backup-ops.test.ts`, `tests/shared/contract.test.ts`, `tests/main/ipc.test.ts`

**Interfaces:**

- Consumes: Tasks 1–2
- Produces:
  - `interface HandlerContext { backupDir: string; isDefaultBackupDir: boolean; appVersion: string; now: () => Date }` (`src/core/context.ts`)
  - `Handlers` becomes `(db: Db, input: OpParsed<K>, ctx: HandlerContext | undefined) => OpOutput<K>`. Existing handlers are unchanged.
  - `invoke(db, name, rawInput, ctx?: HandlerContext)` and `invokeTyped(db, name, input, ctx?)`
  - `registerIpc(ipcMain, db, getContext?: () => HandlerContext)` calls `getContext?.()` on every request.
  - `api['backup.create']`: input `z.object({})`, output `BackupResult`, `destructive: false`. Description: "Saves a backup of all data as a .zip in the user's backup folder and returns its path. Does not change any data. Restoring is only possible from the app."
  - `api['backup.list']`: input `z.object({})`, output `BackupList`, `destructive: false`. Description: "Lists the backups in the user's backup folder, newest first."
  - Services: `createBackupOp(db, _input, ctx)` writes `kind: 'manual'` to `uniqueBackupPath(ctx.backupDir, backupFileName('manual', ctx.now()))`. `listBackupsOp(db, _input, ctx)` returns `{ dir, isDefaultDir, backups }`. Without `ctx`, both throw a plain `Error` (→ `INTERNAL`).

- [ ] **Step 1: Write the failing tests:**
  - `invoke(db, 'backup.create', {}, ctx)` with a temp dir → `ok: true` and the file exists with a `mutumcash-backup-` prefix. A second call in the same minute → a `-2` file.
  - `invoke(db, 'backup.list', {}, ctx)` → lists it. With `backupDir` missing → `ok: false`, key `errors.backupDirMissing`.
  - `invoke(db, 'backup.create', {})` without ctx → `ok: false`, code `INTERNAL`.
  - Contract test: `Object.keys(api)` contains no name matching `/restore/i`, and no op's input schema has a key matching `/backupDir|autoBackup/`.
  - IPC test: `getContext` is called per request, and existing assertions still pass.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): backup.create and backup.list contract operations`

---

### Task 6: Main process: backup IPC, restore orchestration, startup swap, preload

**Files:**

- Create: `src/main/backup.ts`
- Modify: `src/main/paths.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, locale files (`errors.backupSafetyFailed`, `errors.restoreFailed`, `errors.inspectionExpired`)
- Test: `tests/main/backup.test.ts`

**Interfaces:**

- Consumes: everything from Tasks 1–5
- Produces:
  - `paths.ts`: `defaultBackupDir()` (`userData/backups`, created on demand), `backupConfigPath()`, `pendingRestoreDir()` (`userData/restore-pending`), `inspectWorkRoot()` (`userData/restore-inspect`)
  - `src/main/backup.ts`:
    ```ts
    interface BackupDeps {
      db: Db;
      appVersion: string;
      appSchemaVersion: number;
      now: () => Date;
      paths: {
        defaultBackupDir: string;
        configFile: string;
        pendingDir: string;
        inspectRoot: string;
      };
      dialogs: {
        saveZip(defaultName: string): Promise<string | null>;
        openZip(): Promise<string | null>;
        pickFolder(): Promise<string | null>;
      };
      relaunch(): void; // app.relaunch(); app.quit()
      notify(): void; // sends 'backup:changed' to the window
    }
    createBackupController(deps: BackupDeps): BackupController
    registerBackupIpc(ipcMain: Pick<IpcMain, 'handle'>, c: BackupController): void
    ```
  - `BackupController` methods. Each returns `Result<T>` and never throws:
    - `status(): Result<{ lastAuto: AutoBackupResult | null; restored: PendingRestoreInfo | null }>`: `restored` is returned once, then cleared.
    - `getConfig(): Result<BackupConfig>`
    - `setConfig(cfg: BackupConfig): Result<BackupConfig>`: starts or stops the auto timer.
    - `pickFolder(): Result<BackupConfig | null>`
    - `saveAs(): Result<BackupResult | null>`
    - `inspect(arg: { path: string } | { pick: true }): Result<{ token: string; manifest: BackupManifest; counts: { accounts: number; transactions: number }; fileName: string } | null>`
    - `restore(token: string): Result<null>`
    - `context(): HandlerContext`: for `registerIpc`.
    - `startAuto(): void`
    - `setRestored(info: PendingRestoreInfo): void`
    - `stop(): void`
  - IPC channels: `backup:status`, `backup:getConfig`, `backup:setConfig`, `backup:pickFolder`, `backup:saveAs`, `backup:inspect`, `backup:restore`. Event: `backup:changed`.
  - Preload: `window.api.backup = { status, getConfig, setConfig, pickFolder, saveAs, inspect, restore, onChanged(cb): () => void }`, typed with the shapes above.

- [ ] **Step 1: Write the failing tests** (controller with fake dialogs, a `relaunch` spy, temp paths, `createTestDb()`):
  - `saveAs`: the dialog returns a path → a file is written there with kind `manual`. The dialog returns `null` → `ok: true, data: null` and nothing is written.
  - `inspect({ path })` on a good backup → token + counts. On a bad zip → `ok: false` with `errors.backupInvalid`, and `inspectRoot` has no leftover folder.
  - `restore(token)`:
    1. A `pre-restore` zip appears in the backup folder.
    2. `pendingDir/pending.json` exists.
    3. `relaunch` is called once.
  - Safety backup failure (backup folder removed before `restore`) → `ok: false`, key `errors.backupSafetyFailed`. Nothing is staged and `relaunch` isn't called.
  - Stale token: inspect A, inspect B, `restore(tokenA)` → `errors.inspectionExpired`, and A's work folder is gone. `restore(tokenB)` works.
  - `setConfig({ backupDir: '/nope', autoBackup: true })` → `errors.backupDirInvalid`, and the config is unchanged. `setConfig({ backupDir: null, autoBackup: false })` stops the timer (no `onResult` after advancing 1 h with fake timers).
  - `context().backupDir` follows the config (default dir when `null`).
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement `src/main/backup.ts`, paths and preload.**
  - Keep a single `{ token, workDir, inspection }`. A new `inspect` deletes the previous work folder.
  - `restore`:
    1. Validate the token.
    2. **Stage-3 check point:** add the comment `// Stage 3: refuse here while another MutumCash process has the DB open.`
    3. `createBackup(kind: 'pre-restore')` into `uniqueBackupPath(backupDir, …)`. On failure → `backupSafetyFailed`.
    4. `stagePendingRestore`.
    5. `relaunch()`.
- [ ] **Step 4: Wire startup in `src/main/index.ts`:**
  1. `const pending = applyPendingRestore(dbPath(), pendingRestoreDir())`.
  2. `try { db = openDb(...) } catch (e) { if (pending) { pending.rollback(); db = openDb(...); show translated dialog 'errors.restoreFailed' (English via shared i18n is fine before settings load) } else { existing error path } }`.
  3. On success with `pending`, call `pending.commit()` and `controller.setRestored(pending.info)`.
  4. Then `registerIpc(ipcMain, db, controller.context)`, `registerBackupIpc`, `controller.startAuto()` (when the config allows) and the watcher.
  5. In `before-quit`, call `controller.stop()`.
  - `appVersion = app.getVersion()`, `appSchemaVersion = readAppSchemaVersion(migrationsPath())`. Dialogs use `dialog.showSaveDialog`/`showOpenDialog` with the `zip` filter.
  - Dev mode: `app.relaunch()` under `electron-vite dev` may not reload the dev server. If so, the window just quits, which is acceptable. Note it in the PR.
- [ ] **Step 5: Run** `npm run verify`. Expected: PASS. Then run a headless smoke: `env -u ELECTRON_RUN_AS_NODE npx electron-vite preview` for ~15 s, with no errors in the log, and `userData/backups` contains one `mutumcash-auto-*.zip` if the profile is onboarded.
- [ ] **Step 6: Commit** `feat(main): backup IPC, restore on relaunch and startup swap`

---

### Task 7: Settings → Backup section, startup notices, docs

**Files:**

- Create: `src/renderer/src/lib/backup.ts`, `src/renderer/src/components/BackupSection.tsx`, `src/renderer/src/components/BackupNotices.tsx`
- Modify: `src/renderer/src/routes/settings.tsx` (render `<BackupSection/>` below the existing fields), the app shell where `Toaster` lives (mount `<BackupNotices/>` once), locale files (`backup.*` namespace), `vitest.config.mts` (coverage include), `ARCHITECTURE.md` (Backup section: zip format, `src/core/backup/`, restore on relaunch, AI boundary), `README*.md` roadmap row → Done
- Test: `tests/renderer/BackupSection.test.tsx`

**Interfaces:**

- Consumes: `call('backup.list')` / `call('backup.create')` via `lib/api.ts`; `window.api.backup.*` (Task 6); `ConfirmDialog`; `useFormatting()` (i18n) for dates and sizes.
- Produces:
  - `lib/backup.ts`:
    - `useBackupList()` (query key `['backups']`)
    - `useBackupConfig()` (`['backupConfig']`)
    - `useBackupStatus()` (`['backupStatus']`)
    - `unwrap<T>(r: Result<T>): T`, which throws a translated `AppError` like `call()`
    - `window.api.backup.onChanged` invalidates all three keys
  - `BackupSection` follows the spec sketch:
    - an automatic switch with last-auto time and kept count
    - the folder path, with **Change…** (`pickFolder`) and **Use default** (`setConfig({ backupDir: null })`)
    - a warning line when `backup.list` fails with `errors.backupDirMissing` or `lastAuto.ok === false`
    - **Back up now…** (`saveAs`; success toast with the path)
    - **Restore…** (`inspect({ pick: true })`)
    - a list of entries, each with **Restore** (`inspect({ path })`)
  - The confirm dialog uses the key `backup.restoreConfirm` with params `{ date, accounts, transactions }`. The confirm button is destructive-styled with the key `backup.restoreAndRestart`. Confirming calls `restore(token)`.
  - `BackupNotices`: on mount, reads `status()` once and shows a success toast `backup.restored` (`{ date }`) when `restored`, and a warning toast when `lastAuto.ok === false`. It does this at most once per session.

- [ ] **Step 1: Write the failing tests** (testing-library, `window.api` mocked):
  - Renders the folder path and two list rows from a mocked `backup.list`.
  - `backup.list` failing with `errors.backupDirMissing` → the warning text is visible.
  - Clicking a row's **Restore**:
    1. `inspect` is called with that path.
    2. The dialog shows the counts.
    3. Clicking confirm calls `restore` with the returned token.
    4. Cancelling instead never calls `restore`.
  - **Back up now…** → `saveAs` is called, and a `null` result shows no toast.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the components, keys (en, pt-BR, es) and docs.
- [ ] **Step 4: Run** `npm run verify`. Expected: PASS (coverage ≥ 80 % with the new files included). Then hand the human this manual checklist:
  - **Back up now…** saves a zip that opens in Finder and contains the two files.
  - A fresh start creates one auto backup, and restarting creates none.
  - Pointing the folder to a USB stick and ejecting it shows the warning.
  - Restoring an older backup shows the counts, restarts, shows the data plus the "restored" toast, and leaves a `pre-restore` zip.
  - Restoring that `pre-restore` zip brings the data back.
- [ ] **Step 5: Commit** `feat(renderer): backup settings section and restore flow`
