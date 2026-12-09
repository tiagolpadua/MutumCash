# Backup and Restore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Revised 2026-12-09** for the data-folder architecture on `dev` (`FolderController` + `FolderSession`). The earlier version (single `dbPath()`, pending restore + relaunch) is obsolete; don't reuse it.

**Goal:** Manual and automatic single-file `.zip` backups of the open data folder, plus a safe restore that swaps `work.db` inside the open `FolderSession` and publishes it, with no relaunch.

**Architecture:** The zip, inspection, listing, rotation and auto-backup steps live in Node-only modules under `src/core/backup/`. Restore lives in `FolderSession.restore()` (`src/core/folder/session.ts`): migrate the incoming file aside, swap `work.db` with rollback, reopen, publish. `FolderController.restore()` serializes it with open/close/switch. The contract gains `backup.create` and `backup.list`, which receive a `HandlerContext` built by main from the open session. Everything else is main-only IPC (`backup:*`) that the AI can't reach: restore, dialogs and the per-install `backup-config.json`. Backups go to `<backupDir>/<folderId>/`.

**Tech Stack:** Electron, better-sqlite3 (`VACUUM INTO`), drizzle migrations, `fflate` (`zipSync`/`unzipSync`), zod 4, i18next, React 19 + TanStack Query, Vitest under Electron.

**Spec:** `docs/superpowers/specs/2026-12-08-backup-restore-design.md` (revised 2026-12-09)

## Global Constraints

- Work in `.worktrees/backup-restore` on `feat/backup-restore`, branched from local `dev` (AGENTS.md "Feature workflow").
- `src/core` and `src/shared` never import `electron`. `src/shared` has no Node imports. Both are enforced by `tests/core/no-electron.test.ts`.
- Handlers stay **synchronous**. `invoke` never throws. With no folder open, `registerIpc` keeps answering `NO_FOLDER`.
- Every change to `work.db` goes through `FolderSession`. Nothing in main renames or copies `work.db` directly.
- Every new `AppError` key exists in `en.json`, `pt-BR.json` and `es.json` (the `error-keys` and `locales` tests enforce this). No hard-coded UI text.
- Contract descriptions are in English.
- Zip name: `mutumcash-backup-YYYY-MM-DD-HHmm.zip` (manual), `mutumcash-auto-…zip`, `mutumcash-pre-restore-…zip`, local time. Collisions get `-2`, `-3`…
- Zip contents for `formatVersion: 1`: exactly `manifest.json` and `mutumcash.db`.
- Manifest: `{ format: 'mutumcash-backup', formatVersion: 1, appVersion, schemaVersion, createdAt (ISO), kind, folderId, folderName }`. `schemaVersion` = `dbSchemaVersion()` of the copied db; the app's version is `latestMigration(migrationsFolder)`. Both come from `src/core/folder/snapshot.ts`.
- Backups of a folder live in `<backupDir>/<folderId>/`. Auto backups: at most one per 24 h per folder, checked when a folder opens and every hour, newest **10** `auto` kept per folder. `pre-restore` and manual files are never deleted.
- Default backup folder: `userData/backups`. Preferences go in `userData/backup-config.json` (`{ backupDir: string | null, autoBackup: boolean }`, default `{ null, true }`), never in the DB and never in the contract.
- Quality gate: `npm run verify`. Add tested renderer files to `coverage.include` in `vitest.config.mts`.

## Review Focus

1. **A folder path with an apostrophe or unicode** (e.g. `/Users/x/Tiago's Mac/Backups`, iCloud's `com~apple~CloudDocs`): backup must work. `VACUUM INTO` takes the path as a **bound parameter**, never interpolated. Test in Task 2.
2. **A valid SQLite file that isn't a MutumCash database** (no `__drizzle_migrations`, or missing `accounts`) zipped with a valid manifest: refused as `errors.backupInvalid` at inspection. Test in Task 2.
3. **Restore never leaves the session without a working db.** Every failure after the swap (reopen throws) puts the old `work.db` back and the session keeps answering requests. A migration failure happens on `incoming.db`, before the swap. Test in Task 3.
4. **Restore reaches the data folder.** After a successful restore the folder manifest revision is base + 1 and its db has the restored rows; a publish failure leaves the restored data in `work.db` with status `error` (it retries), not a failed restore. Test in Task 3.
5. **Newest auto backup dated in the future** (clock moved back, folder copied from another machine): it counts as stale, and a new auto backup is made. Test in Task 4.
6. **A stale inspection token** (inspect A, inspect B, confirm A) or a folder switch between inspect and confirm: refused, temp folders removed. Test in Task 6.

---

### Task 1: Backup names, shared types, per-folder listing/rotation, per-install config

**Files:**

- Create: `src/shared/schemas/backup.ts`, `src/core/backup/names.ts`, `src/core/backup/folder.ts`, `src/core/backup/config.ts`
- Modify: `src/shared/locales/{en,pt-BR,es}.json` (`errors.backupDirMissing`, `errors.backupDirInvalid`)
- Test: `tests/core/backup/folder.test.ts`

**Interfaces:**

- Produces (`src/shared/schemas/backup.ts`):
  - `type BackupKind = 'manual' | 'auto' | 'pre-restore'`
  - `backupManifestSchema` (zod: `format: z.literal('mutumcash-backup')`, `formatVersion: z.number().int().positive()`, `appVersion: z.string()`, `schemaVersion: z.number().int().nonnegative()`, `createdAt: z.iso.datetime()`, `kind`, `folderId: z.string().min(1)`, `folderName: z.string()`) and `type BackupManifest`
  - `const BACKUP_FORMAT_VERSION = 1`
  - `interface BackupEntry { fileName: string; path: string; kind: BackupKind; createdAt: string; sizeBytes: number }`
  - `interface BackupResult { path: string; createdAt: string; sizeBytes: number }`
  - `interface BackupList { dir: string; isDefaultDir: boolean; backups: BackupEntry[] }`
- Produces (`src/core/backup/names.ts`):
  - `backupFileName(kind: BackupKind, at: Date): string`
  - `parseBackupFileName(name: string): { kind: BackupKind; createdAt: Date } | null`
  - `uniqueBackupPath(dir: string, fileName: string): string` returns the first free `name.zip`, `name-2.zip`, …
- Produces (`src/core/backup/folder.ts`):
  - `folderBackupDir(backupDir: string, folderId: string): string` → `join(backupDir, folderId)`
  - `ensureFolderBackupDir(backupDir: string, folderId: string): string`: checks `backupDir` exists (else `AppError('NOT_FOUND', 'errors.backupDirMissing', { dir: backupDir })`), then `mkdirSync(sub, { recursive: true })`, returns `sub`.
  - `listBackups(backupDir: string, folderId: string): BackupEntry[]`: newest first. Missing `backupDir` → `backupDirMissing`. Missing `<folderId>` subfolder → `[]`.
  - `rotateBackups(dir: string, keepAuto = 10): string[]`: in one `<folderId>` folder; returns the deleted paths.
  - `validateBackupDir(dir: string): void`: absolute path, existing directory, writable (`fs.accessSync(W_OK)`). Otherwise `AppError('VALIDATION', 'errors.backupDirInvalid', { dir })`.
- Produces (`src/core/backup/config.ts`):
  - `interface BackupConfig { backupDir: string | null; autoBackup: boolean }`
  - `readBackupConfig(file: string): BackupConfig`: a missing or corrupt file gives `{ backupDir: null, autoBackup: true }`.
  - `writeBackupConfig(file: string, cfg: BackupConfig): void`: validates `backupDir` when not null, writes atomically (tmp + rename).

- [ ] **Step 1: Write the failing tests** in `tests/core/backup/folder.test.ts`, using `mkdtempSync(join(tmpdir(), 'mc-'))`:
  - `backupFileName('auto', new Date(2026, 11, 8, 9, 5))` → `'mutumcash-auto-2026-12-08-0905.zip'`. Manual → `'mutumcash-backup-…'`. Pre-restore → `'mutumcash-pre-restore-…'`.
  - `parseBackupFileName('mutumcash-pre-restore-2026-12-08-0905-2.zip')` → kind `pre-restore`, local 2026-12-08 09:05. `parseBackupFileName('notes.zip')` → `null`.
  - `uniqueBackupPath`: with `a.zip` present → `a-2.zip`; with `a.zip` and `a-2.zip` → `a-3.zip`.
  - `listBackups(root, 'f1')`: with 3 backup files of different kinds plus `notes.txt` in `root/f1` and one auto in `root/f2`, returns the 3 `f1` entries newest first with the right `kind` and `sizeBytes`. `listBackups(root, 'none')` → `[]`. Missing `root` → `errors.backupDirMissing`.
  - `ensureFolderBackupDir`: creates the subfolder; missing root → `backupDirMissing`.
  - `rotateBackups(root/f1)`: with 12 auto, 7 pre-restore, 2 manual and `other.zip`, deletes exactly the 2 oldest auto; `root/f2` untouched.
  - `validateBackupDir`: refuses a relative path, a file and a missing path with `errors.backupDirInvalid`; accepts a temp dir.
  - `readBackupConfig`: missing file and a file containing `{` both give the defaults. `writeBackupConfig` round-trips, refuses an invalid `backupDir`, accepts `null`.
- [ ] **Step 2: Run** `npm test -- tests/core/backup/folder.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3: Implement** the four modules and add the two error keys in all three locale files (`backupDirMissing`: "The backup folder {{dir}} is not available", `backupDirInvalid`: "{{dir}} is not a folder MutumCash can write to"; translate for pt-BR and es).
- [ ] **Step 4: Run** `npm test`. Expected: PASS, including the `locales` and `error-keys` tests.
- [ ] **Step 5: Commit** `feat(core): backup names, per-folder listing/rotation and per-install config`

---

### Task 2: Create and inspect backups

**Files:**

- Create: `src/core/backup/create.ts`, `src/core/backup/inspect.ts`
- Modify: `package.json` (`npm i fflate`), locale files (`errors.backupInvalid`, `errors.backupNewerSchema`, `errors.backupNewerFormat`, `errors.backupWriteFailed`)
- Test: `tests/core/backup/create-inspect.test.ts`

**Interfaces:**

- Consumes: Task 1 types; `dbSchemaVersion`, `latestMigration` from `src/core/folder/snapshot.ts`
- Produces:
  - `interface BackupFolderRef { id: string; name: string }`
  - `createBackup(db: Db, opts: { outPath: string; kind: BackupKind; appVersion: string; folder: BackupFolderRef; now: Date }): BackupResult` (synchronous)
  - `interface BackupInspection { manifest: BackupManifest; extractedDbPath: string; counts: { accounts: number; transactions: number } }`
  - `inspectBackup(zipPath: string, opts: { workDir: string; appSchemaVersion: number }): BackupInspection`
  - `const MAX_DB_ENTRY_BYTES = 2 * 1024 ** 3`, `const MAX_MANIFEST_BYTES = 64 * 1024`

- [ ] **Step 1: Write the failing tests:**
  - Round trip: a file-backed db opened with `openDb(tmp, 'drizzle')`, onboarded, with 1 account and 2 transactions. `createBackup` into a temp dir with `folder: { id: 'f1', name: 'Finanças' }`. The file exists. `unzipSync` gives exactly `['manifest.json', 'mutumcash.db']`. The manifest parses, has `kind: 'manual'`, `folderId: 'f1'`, and `schemaVersion === latestMigration('drizzle')`. `inspectBackup(…, { appSchemaVersion: latestMigration('drizzle') })` returns `counts: { accounts: 1, transactions: 2 }`, and the extracted db is under `workDir`.
  - Consistency: a second connection to the same file runs `BEGIN IMMEDIATE`, inserts, stays uncommitted; `createBackup` from the first connection succeeds and the backup doesn't contain the uncommitted row.
  - Path with apostrophe and unicode: `outPath` inside a folder named `Tiago's ção` works.
  - Write failure: `outPath` in a folder that doesn't exist → `AppError` key `errors.backupWriteFailed`; the parent temp dir has no `*.tmp` or `*.db.tmp` files.
  - `inspectBackup` refuses, with the given key:
    - a text file renamed `.zip` → `backupInvalid`
    - a zip without a manifest → `backupInvalid`
    - a manifest with `format: 'x'` or no `folderId` → `backupInvalid`
    - `formatVersion: 2` → `backupNewerFormat` (`CONFLICT`)
    - an extra entry `photos/a.jpg` → `backupInvalid`
    - a db with bytes overwritten in the middle → `backupInvalid`
    - a plain SQLite db with one unrelated table → `backupInvalid`
    - `appSchemaVersion` = real version − 1 → `backupNewerSchema` (`CONFLICT`)
- [ ] **Step 2: Run** `npm test -- tests/core/backup/create-inspect.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `createBackup`:
    1. `db.$client.prepare('VACUUM INTO ?').run(tmpDb)`, with `tmpDb = outPath + '.db.tmp'`.
    2. `schemaVersion = dbSchemaVersion(tmpDb)`.
    3. `zipSync({ 'manifest.json': strToU8(json), 'mutumcash.db': bytes })`.
    4. Write to `outPath + '.tmp'`, then `renameSync`.
    5. `finally`: remove both temp files.
    6. Wrap fs errors as `AppError('INTERNAL', 'errors.backupWriteFailed', { path })`.
  - `inspectBackup`:
    1. `unzipSync(bytes, { filter })` reads only the two allowed names within the size caps. Any other name or an oversize entry → `backupInvalid`, checked from the filter's `{ name, originalSize }` before inflating.
    2. Write the db to `workDir/mutumcash.db`.
    3. Open it with `new Database(path, { readonly: true, fileMustExist: true })`; check `integrity_check` = `'ok'` and that `__drizzle_migrations`, `accounts` and `transactions` exist; count rows; always close it. Then `dbSchemaVersion(path) > appSchemaVersion` → `backupNewerSchema`.
  - Add the four error keys in the three locales.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): create and inspect zip backups`

---

### Task 3: Restore inside the folder session

**Files:**

- Modify: `src/core/folder/session.ts` (`restore`), `src/core/folder/open.ts` (leftover `work.db.before-restore` recovery), `src/core/folder/constants.ts` (`BEFORE_RESTORE_SUFFIX = '.before-restore'`), `src/main/folder-controller.ts` (`restore`, `onSessionChange`), locale files (`errors.restoreFailed`, `errors.restoreDuringConflict`)
- Test: `tests/core/folder/restore.test.ts`, additions to `tests/core/folder/open.test.ts` and `tests/main/folder-controller.test.ts`

**Interfaces:**

- Produces:
  - `FolderSession.restore(validatedDbPath: string): Promise<void>`. Throws `AppError` (`CONFLICT` / `errors.restoreDuringConflict`, `INTERNAL` / `errors.restoreFailed`); never leaves `currentDb` closed.
  - `FolderSessionOpts.openDbFn?: typeof openDb` (test seam to inject a reopen failure; default `openDb`).
  - `ControllerDeps.onSessionChange?: (session: FolderSession | null) => void`, called after `activateFolder` sets the session and after close/quit clears it.
  - `FolderController.restore(validatedDbPath: string, beforeSwap: (session: FolderSession) => void | Promise<void>): Promise<void>`: runs inside `runExclusive`; no session → `AppError('NO_FOLDER', 'errors.noFolder')`; calls `beforeSwap(session)` and then `session.restore(validatedDbPath)`. If `beforeSwap` throws, `session.restore` is never called.

- [ ] **Step 1: Write the failing tests** in `tests/core/folder/restore.test.ts`. Build a real folder with `createFolder(tmpFolder, deps)` (as in `session.test.ts`), seed account "Old", wrap it in a `FolderSession`; build the "backup" as a separate db file with account "New" via `openDb`.
  - Happy path: `await session.restore(newDbPath)`. `session.db` lists "New" only; `onExternalChange` was called; the folder manifest `revision` is the previous + 1 and `<folder>/mutumcash.db` contains "New"; `<cacheDir>/work.db.before-restore` and `incoming.db` don't exist; a later `accounts.create` through `invoke(session.db, …)` works.
  - Older schema: build the backup db with `openDb` against a temp copy of `drizzle/` whose journal drops the last entry (and its SQL file). After restore, `dbSchemaVersion(work.db) === latestMigration('drizzle')`.
  - Reopen failure: `openDbFn` throws on the call for `work.db` → `restore` rejects with `errors.restoreFailed`; `session.db` lists "Old"; the watcher is running (an external write to `work.db` triggers `onExternalChange`); no `*.before-restore` left.
  - Migration failure on `incoming.db` (a non-db file passed as `validatedDbPath`) → rejects with `errors.restoreFailed`; `work.db` was never renamed.
  - Status `conflict` (force with a `publishFn` returning `conflict`, then `publishNow()`) → `errors.restoreDuringConflict`, data unchanged.
  - Publish failure (`publishFn` returning `{ kind: 'error' }`) → `restore` resolves, `status.state === 'error'`, `session.db` lists "New".
  - Serialization: `restore` and `resolveConflict` started together run one after the other; `close()` started during `restore` waits for it and then publishes.
  - In `open.test.ts`: leftover `work.db.before-restore` with `work.db` missing → after `openFolder`, `work.db` is the old file; with both present → leftover deleted and `publishNow: true`.
  - In `folder-controller.test.ts`: `restore` with no session → `NO_FOLDER`; `beforeSwap` throwing → `session.restore` not called; `onSessionChange` called with the session on open and `null` on close.
- [ ] **Step 2: Run** `npm test -- tests/core/folder/restore.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `FolderSession.restore`** following the spec section "Restore inside the folder session":
  1. `// Stage 3: refuse here while another MutumCash process has work.db open.`
  2. Preconditions: closed → return; `conflict` → throw. Clear debounce/retry, await `inFlightPublish`. Share the existing `inFlightResolve` slot (rename it to `inFlightSwap` if clearer) so restore, resolve and close serialize.
  3. `incoming = join(cacheDir, 'incoming.db')`: `rm` it, `copyFileAtomic(validatedDbPath, incoming)`, `openDbFn(incoming, migrationsFolder).$client.close()`. Any error → remove `incoming*`, throw `restoreFailed`.
  4. `stopWatch()`, close `currentDb`, rename `work.db` (+ existing `-wal`/`-shm`) to `*.before-restore`, rename `incoming` to `work.db`.
  5. `try { newDb = openDbFn(work.db) } catch` → remove new `work.db*`, rename `*.before-restore` back, `currentDb = folder.db = openDbFn(work.db)`, `startWatching()`, throw `restoreFailed`.
  6. Success: `currentDb = folder.db = newDb`, remove `*.before-restore`, `startWatching()`, `onExternalChange?.()`, `await this.publishNow()`.
- [ ] **Step 4: Implement** the `openFolder` leftover check (before `reconcile`), `FolderController.restore` and `onSessionChange`, and the two locale keys.
- [ ] **Step 5: Run** `npm test`. Expected: PASS (existing session/open/controller tests unchanged).
- [ ] **Step 6: Commit** `feat(core): restore a backup into the open folder session and publish it`

---

### Task 4: Automatic backup scheduler

**Files:**

- Create: `src/core/backup/auto.ts`
- Test: `tests/core/backup/auto.test.ts`

**Interfaces:**

- Consumes: `createBackup`, `listBackups`, `rotateBackups`, `ensureFolderBackupDir`, `uniqueBackupPath`, `backupFileName` (Tasks 1–2); `getSettings` (`src/core/services/settings.ts`)
- Produces:
  - `interface AutoBackupTarget { db: Db; backupDir: string; folder: BackupFolderRef }`
  - `type AutoBackupResult = { ok: true; path: string; at: string } | { ok: false; key: string; params: Record<string, string | number>; at: string }`
  - `runAutoBackupOnce(target: AutoBackupTarget, opts: { appVersion: string; now: () => Date }): AutoBackupResult | null`: `null` means nothing was due or the folder isn't onboarded.
  - `startAutoBackup(opts: { getTarget: () => AutoBackupTarget | null; appVersion: string; now: () => Date; intervalMs?: number; onResult: (r: AutoBackupResult) => void }): { stop(): void; checkNow(): void }`: runs once immediately, then every `intervalMs` (default `3_600_000`). `getTarget()` returning `null` skips the tick. `checkNow()` runs a tick right away (used when a folder opens).

- [ ] **Step 1: Write the failing tests** (`vi.useFakeTimers()`, injected `now`, `createTestDb()` onboarded via `settings.initialize`):
  - Not onboarded (`createEmptyDb()`) → `runAutoBackupOnce` returns `null` and writes nothing.
  - Empty backup root → creates `root/f1/mutumcash-auto-….zip`, returns `ok: true`.
  - Newest auto 23 h old → `null`. 25 h old → a new file. Dated 2 days **in the future** → a new file.
  - 10 existing autos older than 24 h → still 10 after the run, oldest gone.
  - Another folder's autos in `root/f2` don't count as "recent" for `f1`.
  - Missing backup root → `{ ok: false, key: 'errors.backupDirMissing' }`.
  - `getTarget` throwing a plain `Error` → `{ ok: false, key: 'errors.unexpected' }`, and advancing 1 h calls `onResult` again.
  - `getTarget()` → `null` → `onResult` not called.
  - `checkNow()` runs a tick immediately; `stop()` stops the timer.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** Due when there is no auto entry, `now - newest.createdAt >= 24h`, or `newest.createdAt > now`. Catch everything inside the tick: `AppError` keeps its key, anything else becomes `errors.unexpected`.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): per-folder automatic daily backup scheduler`

---

### Task 5: Contract operations `backup.create` and `backup.list` with handler context

**Files:**

- Create: `src/core/context.ts`, `src/core/services/backup.ts`
- Modify: `src/core/handlers.ts`, `src/core/invoke.ts`, `src/main/ipc.ts`, `src/shared/api.ts`
- Test: `tests/core/backup/ops.test.ts`, `tests/shared/contract.test.ts` (or the existing api test), `tests/main/ipc.test.ts`

**Interfaces:**

- Consumes: Tasks 1–2
- Produces:
  - `interface HandlerContext { backupDir: string; isDefaultBackupDir: boolean; folder: BackupFolderRef; appVersion: string; now: () => Date }` (`src/core/context.ts`)
  - `Handlers` becomes `(db: Db, input: OpParsed<K>, ctx: HandlerContext | undefined) => OpOutput<K>`. Existing handlers are unchanged (they ignore the third argument).
  - `invoke(db, name, rawInput, ctx?: HandlerContext)` and `invokeTyped(db, name, input, ctx?)`
  - `registerIpc(ipcMain, getSession, getContext?: (session: FolderSession) => HandlerContext)` calls `getContext?.(session)` on every request that has a session.
  - `api['backup.create']`: input `z.object({})`, output `BackupResult`, `destructive: false`. Description: "Saves a backup of all data in the open data folder as a .zip in the user's backup folder and returns its path. Does not change any data. Restoring is only possible from the app."
  - `api['backup.list']`: input `z.object({})`, output `BackupList`, `destructive: false`. Description: "Lists the backups of the open data folder in the user's backup folder, newest first, with kind (manual, auto, pre-restore), creation time and size."
  - Services: `createBackupOp(db, _input, ctx)` writes `kind: 'manual'` to `uniqueBackupPath(ensureFolderBackupDir(ctx.backupDir, ctx.folder.id), backupFileName('manual', ctx.now()))`. `listBackupsOp(db, _input, ctx)` returns `{ dir: folderBackupDir(…), isDefaultDir, backups: listBackups(…) }`. Without `ctx`, both throw a plain `Error` (→ `INTERNAL`).

- [ ] **Step 1: Write the failing tests:**
  - `invoke(db, 'backup.create', {}, ctx)` with a temp root → `ok: true` and `root/<folderId>/mutumcash-backup-….zip` exists. A second call in the same minute → a `-2` file.
  - `invoke(db, 'backup.list', {}, ctx)` → lists it. Missing root → `ok: false`, key `errors.backupDirMissing`.
  - `invoke(db, 'backup.create', {})` without ctx → `ok: false`, code `INTERNAL`.
  - Contract test: `Object.keys(api)` contains no name matching `/restore/i`, and no op's input schema has a key matching `/backupDir|autoBackup/`.
  - IPC test: `getContext` is called per request with the current session; with no session it isn't called and the result is `NO_FOLDER`; existing assertions still pass.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** as specified.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(core): backup.create and backup.list contract operations`

---

### Task 6: Main process: backup controller, IPC, restore orchestration, preload

**Files:**

- Create: `src/main/backup.ts`
- Modify: `src/main/paths.ts`, `src/main/index.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, locale files (`errors.backupSafetyFailed`, `errors.inspectionExpired`)
- Test: `tests/main/backup.test.ts`

**Interfaces:**

- Consumes: everything from Tasks 1–5; `FolderController.restore`, `FolderController.session`, `onSessionChange` (Task 3)
- Produces:
  - `paths.ts`: `defaultBackupDir()` (`userData/backups`, created on demand), `backupConfigPath()` (`userData/backup-config.json`), `inspectWorkRoot()` (`userData/restore-inspect`)
  - `src/main/backup.ts`:
    ```ts
    interface BackupDeps {
      folders: Pick<FolderController, 'session' | 'restore'>;
      appVersion: string;
      appSchemaVersion: number; // latestMigration(migrationsPath())
      now: () => Date;
      paths: { defaultBackupDir: string; configFile: string; inspectRoot: string };
      dialogs: {
        saveZip(defaultName: string): Promise<string | null>;
        openZip(): Promise<string | null>;
        pickFolder(): Promise<string | null>;
      };
      notify(): void; // sends 'backup:changed' to the window
    }
    createBackupController(deps: BackupDeps): BackupController
    registerBackupIpc(ipcMain: Pick<IpcMain, 'handle'>, c: BackupController): void
    ```
  - `BackupController` methods. IPC-facing ones return `Result<T>` and never throw:
    - `status(): Result<{ lastAuto: AutoBackupResult | null }>`
    - `getConfig(): Result<BackupConfig>`
    - `setConfig(cfg: BackupConfig): Result<BackupConfig>`: starts or stops the auto timer.
    - `pickFolder(): Promise<Result<BackupConfig | null>>`
    - `saveAs(): Promise<Result<BackupResult | null>>`
    - `inspect(arg: { path: string } | { pick: true }): Promise<Result<{ token: string; manifest: BackupManifest; counts: { accounts: number; transactions: number }; fileName: string; sameFolder: boolean } | null>>`
    - `restore(token: string): Promise<Result<{ createdAt: string }>>`
    - `context(session: FolderSession): HandlerContext`: for `registerIpc`.
    - `onSessionChange(session: FolderSession | null): void`: drops the held inspection; on a session, calls the scheduler's `checkNow()` and resets `lastAuto`.
    - `start(): void` / `stop(): void`
  - IPC channels: `backup:status`, `backup:getConfig`, `backup:setConfig`, `backup:pickFolder`, `backup:saveAs`, `backup:inspect`, `backup:restore`. Event: `backup:changed`.
  - Preload: `window.api.backup = { status, getConfig, setConfig, pickFolder, saveAs, inspect, restore, onChanged(cb): () => void }`, typed with the shapes above.

- [ ] **Step 1: Write the failing tests** (controller with fake dialogs, temp paths, and a fake `folders` whose `session` is a real `FolderSession` on a temp folder, or a stub exposing `db` and `folder`; `restore` is a spy that awaits `beforeSwap(session)`):
  - `saveAs`: dialog path → a `manual` zip there; dialog `null` → `ok: true, data: null`, nothing written. No session → `NO_FOLDER`.
  - `inspect({ path })` on a good backup → token, counts, `sameFolder: true`; on a backup with another `folderId` → `sameFolder: false`; on a bad zip → `errors.backupInvalid`, and `inspectRoot` has no leftover folder.
  - `restore(token)`: a `pre-restore` zip appears in `<backupDir>/<folderId>/` **before** `folders.restore` swaps (assert inside the spy); `folders.restore` got the extracted db path; the inspection dir is removed after success.
  - Safety backup failure (backup root removed before `restore`) → `errors.backupSafetyFailed`; the spy's swap never ran.
  - Stale token: inspect A, inspect B, `restore(tokenA)` → `errors.inspectionExpired`, A's work dir gone; `restore(tokenB)` works. `onSessionChange(null)` after inspect → that token is expired.
  - `setConfig({ backupDir: '/nope', autoBackup: true })` → `errors.backupDirInvalid`, config unchanged. `setConfig({ backupDir: null, autoBackup: false })` stops the timer.
  - `context(session).backupDir` follows the config (default dir when `null`) and `folder.id` is the session's `folderId`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement `src/main/backup.ts`, paths and preload.**
  - Hold a single `{ token, workDir, inspection, folderId }`. A new `inspect`, or a session change, deletes the previous work dir.
  - `restore`: validate the token and that the open session's `folderId` is the one it was inspected under, then `folders.restore(extractedDbPath, (session) => createBackup(session.db, { kind: 'pre-restore', outPath: uniqueBackupPath(ensureFolderBackupDir(...), ...), … }))`. Map a failure inside `beforeSwap` to `errors.backupSafetyFailed`; pass through `AppError`s from the session (`restoreFailed`, `restoreDuringConflict`, `NO_FOLDER`).
- [ ] **Step 4: Wire `src/main/index.ts`:**
  1. Create the backup controller before `folderController.startup()`, passing `folderController` and `latestMigration(migrationsPath())`; pass `onSessionChange: (s) => backup.onSessionChange(s)` into the `FolderController` deps.
  2. `registerIpc(ipcMain, () => folderController.session, (s) => backup.context(s))`, `registerBackupIpc(ipcMain, backup)`, `backup.start()` (it respects `autoBackup`).
  3. In `before-quit`, call `backup.stop()` before `folderController.quit()`.
  - Dialogs use `dialog.showSaveDialog`/`showOpenDialog` with the `zip` filter.
- [ ] **Step 5: Run** `npm run verify`. Expected: PASS. Then a headless smoke: `env -u ELECTRON_RUN_AS_NODE npx electron-vite preview` for ~15 s with a profile whose recent folder is onboarded: no errors in the log, and `userData/backups/<folderId>/` contains one `mutumcash-auto-*.zip`.
- [ ] **Step 6: Commit** `feat(main): backup IPC and in-session restore orchestration`

---

### Task 7: Settings → Backup section, notices, docs

**Files:**

- Create: `src/renderer/src/lib/backup.ts`, `src/renderer/src/components/BackupSection.tsx`, `src/renderer/src/components/BackupNotices.tsx`
- Modify: `src/renderer/src/routes/settings.tsx` (render `<BackupSection/>` below the existing fields), `src/renderer/src/App.tsx` (mount `<BackupNotices/>` next to `<Toaster/>`), locale files (`backup.*` namespace), `vitest.config.mts` (coverage include), `docs/ARCHITECTURE.md` (Backup section: zip format, `src/core/backup/`, `<backupDir>/<folderId>/`, in-session restore + publish, AI boundary), `README*.md` roadmap row → Done
- Test: `tests/renderer/BackupSection.test.tsx`

**Interfaces:**

- Consumes: `call('backup.list')` / `call('backup.create')` via `lib/api.ts`; `window.api.backup.*` (Task 6); `window.api.folder` state (folder name); `ConfirmDialog`; `useFormatting()` for dates and sizes.
- Produces:
  - `lib/backup.ts`:
    - `useBackupList()` (query key `['backups']`)
    - `useBackupConfig()` (`['backupConfig']`)
    - `useBackupStatus()` (`['backupStatus']`)
    - `unwrap<T>(r: Result<T>): T`, which throws a translated `AppError` like `call()`
    - `window.api.backup.onChanged` and the folder-changed event invalidate all three keys
  - `BackupSection` follows the spec sketch:
    - an automatic switch with last-auto time and kept count
    - the backup folder path, with **Change…** (`pickFolder`) and **Use default** (`setConfig({ backupDir: null })`)
    - a warning line when `backup.list` fails with `errors.backupDirMissing` or `lastAuto.ok === false`
    - **Back up now…** (`saveAs`; success toast with the path)
    - **Restore…** (`inspect({ pick: true })`)
    - the list of this folder's backups, each with **Restore** (`inspect({ path })`)
  - The confirm dialog uses `backup.restoreConfirm` with `{ folder, date, accounts, transactions }`, plus `backup.otherFolderWarning` with `{ name }` when `sameFolder` is false. The confirm button is destructive-styled with `backup.restore`. Confirming calls `restore(token)`; on success, toast `backup.restored` (`{ date }`) and invalidate `['backups']` (data refetches through the existing `data:changed` event).
  - `BackupNotices`: shows a warning toast when `lastAuto.ok === false`, at most once per session.

- [ ] **Step 1: Write the failing tests** (testing-library, `window.api` mocked):
  - Renders the backup folder path and two list rows from a mocked `backup.list`.
  - `backup.list` failing with `errors.backupDirMissing` → the warning text is visible.
  - Clicking a row's **Restore**:
    1. `inspect` is called with that path.
    2. The dialog shows the counts and the folder name; no other-folder warning when `sameFolder` is true, warning visible when false.
    3. Confirm calls `restore` with the returned token and shows the success toast.
    4. Cancel never calls `restore`.
  - `restore` failing with `errors.restoreDuringConflict` → the translated error is shown.
  - **Back up now…** → `saveAs` is called; a `null` result shows no toast.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the components, keys (en, pt-BR, es) and docs.
- [ ] **Step 4: Run** `npm run verify`. Expected: PASS (coverage ≥ 80 % with the new files included). Then hand the human this manual checklist:
  - **Back up now…** saves a zip that opens in Finder and contains the two files.
  - Opening a folder creates one auto backup under `<backupDir>/<folderId>/`; reopening creates none; a second folder gets its own subfolder.
  - Pointing the backup folder to a USB stick and ejecting it shows the warning.
  - Restoring an older backup shows the counts, replaces the data **without restarting**, shows the "restored" toast, leaves a `pre-restore` zip, and the sync status goes `saving` → `saved`.
  - Opening the same data folder on a second machine (or a second profile) shows the restored data.
  - Restoring that `pre-restore` zip brings the data back.
- [ ] **Step 5: Commit** `feat(renderer): backup settings section and restore flow`
