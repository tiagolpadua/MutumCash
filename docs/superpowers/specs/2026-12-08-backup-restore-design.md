# Design — Backup and restore (stage 2)

Date: 2026-12-08 · Revised: 2026-12-09 (aligned with the data-folder architecture) · Builds on: [foundation design](archived/2026-12-08-fundacao-contas-lancamentos-design.md) (section "Etapa 2"), [i18n design](archived/2026-12-08-i18n-design.md), [data-folder design](archived/2026-12-08-data-folder-design.md), [ARCHITECTURE.md](../../ARCHITECTURE.md)

> **Revision note (2026-12-09).** The first version of this spec assumed one fixed database at `userData/mutumcash.db`, opened at startup. `dev` now uses data folders: `FolderController` opens and switches folders on demand, each open folder works on `userData/folders/<folderId>/work.db` through a `FolderSession`, and publishes snapshots to `<dataFolder>/mutumcash.db` + `mutumcash.json`. This revision changes three things:
>
> 1. **Restore swaps `work.db` inside the open `FolderSession` and publishes**, with no relaunch. The "pending restore + relaunch" flow is gone.
> 2. **Backups are grouped per data folder** under the per-install backup folder: `<backupDir>/<folderId>/`.
> 3. **Schema versions use the data-folder helpers** (`latestMigration`, `dbSchemaVersion`), not a migration count.

## Intent

A user's financial data lives in a data folder, usually a synced one (OneDrive, iCloud Drive, Dropbox). Syncing protects against losing the computer, but it also **spreads mistakes**: a mass delete, a bad import or a corrupt file reaches every machine, and deleting the folder deletes it everywhere. MutumCash needs backups that do not share that fate:

1. **Manual backup:** the user saves a single `.zip` wherever they want, and can later **restore** from it.
2. **Automatic backup:** the app keeps a rolling set of daily backups of the open data folder in a backup folder on this computer. By default it is local; the user can point it to another folder (an external disk, a different cloud).

## Goals

1. **"Back up now…"** writes a single `mutumcash-backup-YYYY-MM-DD-HHmm.zip` to a location the user picks, with a consistent copy of the open folder's database and a `manifest.json`. It is safe while the app is in use.
2. **Automatic daily backups** of the open data folder into `<backupDir>/<folderId>/`, at most one per 24 h per folder, keeping the newest **10** automatic ones per folder.
3. **Backup folder** defaults to `userData/backups`. The user can change it in Settings. If it is missing or not writable, the app **warns visibly** and never fails silently.
4. **Restore** from a `.zip`, picked from a file dialog or from the list of backups of the open folder:
   - The app validates the file before touching anything.
   - The user confirms on a screen that shows what will be restored.
   - The app writes a **safety backup** of the current data first.
   - The app swaps the open folder's `work.db` **in place, without restarting**, then **publishes** it, so the data folder and other machines get the restored data as a new revision.
   - If the swap fails, the old data comes back and the session keeps working.
5. Backups made by an older app (older schema) are accepted and migrated. Backups from a **newer** schema are refused.
6. **Creating and listing backups are contract operations**, so the AI can use them in stage 3. **Restore is not** in the contract, and the AI cannot reach it.
7. All user-facing text goes through i18n keys (en, pt-BR, es), and core errors are `AppError(code, key, params)`.

## Non-goals

- Cloud upload or network transfer. Off-machine protection of backups only comes from the user choosing a synced or external backup folder.
- Encrypting or password-protecting the zip.
- Partial restore or merging a backup into the current data. Restore always replaces everything in the open folder.
- CSV/OFX export.
- Configurable frequency or retention. Fixed at daily and 10 per folder.
- Backing up a data folder that is not open. Automatic backups run only for the open folder.
- Restoring with no folder open, or restoring into a new folder. (The user creates a folder first, then restores into it.)
- Detecting MCP/CLI processes that have `work.db` open. They don't exist yet, see "Stage 3 hook".

## Anti-goals (failure even if it "works")

- A restore that leaves the user with **no usable data**: half-swapped files, a `work.db` that won't open, and no way back.
- Overwriting `work.db` while a connection has it open. In WAL mode this corrupts it.
- A restore that changes `work.db` but leaves `state.json`, the data folder and other machines unaware of it, or that silently overwrites a newer revision another machine published.
- Automatic backups that silently stop, for example because an external disk is unplugged, while the user believes they're protected.
- Accepting a backup the app can't actually understand (newer schema, corrupt file) and discovering that only after the swap.
- Rotation deleting a backup the user saved by hand, a safety backup, or another folder's backups.
- Storing automatic backups only inside the data folder, where a deleted or corrupted folder takes its backups with it.

## Constraints

- Everything from the foundation, i18n and data-folder specs holds:
  - `src/core` and `src/shared` never import electron, and `src/shared` has no Node imports.
  - The renderer only talks to `window.api`.
  - `invoke` returns `Result` and never throws. Handlers are **synchronous**.
  - The database a request sees is `getSession()?.db`; with no folder open, operations return `NO_FOLDER`.
  - Every replacement of `work.db` goes through the `FolderSession`, like `resolveWithFolder` does.
- Branch from local `dev` (AGENTS.md "Feature workflow").
- Quality bar: `npm run verify` (typecheck + oxlint `--deny-warnings` + oxfmt + coverage ≥ 80 %).
- New dependency: **`fflate`** (pure JS zip).

## Approaches considered

**How restore swaps the database** (user's pick, revised 2026-12-09: B)

- **B. Chosen: swap `work.db` inside the open `FolderSession`, then publish.** `FolderSession` already does this for runtime conflicts (`resolveWithFolder`): stop the watcher, close the connection, swap the file, reopen it, restart the watcher, notify the renderer. `registerIpc` already reads `getSession().db` on every request, so no IPC rebinding is needed. Restore adds a rollback on failure and a publish at the end. The cost the first version wanted to avoid (a mutable `Db`, rebinding IPC) has already been paid by the data-folder work.
- A. Rejected (was chosen in the first version): stage a pending restore and swap on relaunch. At startup `FolderController` reopens the most recent folder, checks the lock and reconciles `state.json` against the folder; a file swapped outside the session would race with that, and the restored data would only reach the folder on some later publish. It also closes the window for nothing.
- Rejected: copying tables from the backup into the open connection. Fragile with every migration.
- Rejected: overwriting `work.db` while it is open. Corrupts it in WAL mode.

**Where automatic backups go** (user's pick, revised 2026-12-09)

- **Chosen: a per-install backup folder (default `userData/backups`, changeable in Settings), with one subfolder per data folder: `<backupDir>/<folderId>/`.**
  - Backups don't share fate with the data folder: deleting or corrupting the synced folder, on any machine, doesn't touch them.
  - Each machine keeps its own backups, so two machines never rotate each other's files.
  - Listing and rotation only ever see the open folder's backups.
- Rejected: `<dataFolder>/backups/` for automatic backups. It syncs, so a deleted folder takes them along, every machine writes and rotates in the same place, and the synced folder grows by 10 × the db size. `<dataFolder>/backups/` stays what it is today: the place for conflict-loser copies.
- Rejected: one flat folder for every data folder. Listing, rotation and "restore the last backup" would mix folders.

**How the consistent copy is made** (builder's call)

- **Chosen: `VACUUM INTO ?`** with the path as a bound parameter. It is synchronous, so `backup.create` fits the synchronous handlers contract the AI path uses. It runs as a read transaction, consistent in WAL mode alongside other connections, and produces a compact file with no `-wal`.
- Rejected: `db.backup()` / `snapshotDb`. Asynchronous, so `invoke` would have to become async for this one operation. (Publish keeps using `snapshotDb`; it is already async.)

## Design

### Backup file format

A zip named `mutumcash-backup-YYYY-MM-DD-HHmm.zip` (local time) containing exactly:

- `manifest.json`:
  ```json
  {
    "format": "mutumcash-backup",
    "formatVersion": 1,
    "appVersion": "1.0.0",
    "schemaVersion": 1765200000000,
    "createdAt": "2026-12-08T14:30:00.000Z",
    "kind": "manual",
    "folderId": "6f1c…",
    "folderName": "Finanças"
  }
  ```
  - `kind` is `manual`, `auto` or `pre-restore`.
  - `schemaVersion` is `dbSchemaVersion()` of the copied db: `MAX(created_at)` of `__drizzle_migrations`, the same measure the data-folder code compares against `latestMigration(migrationsFolder)`.
  - `folderId` / `folderName` identify the data folder the backup came from. They are informative: they decide where the app files the backup and add a warning when restoring into a different folder, but never block a restore.
- `mutumcash.db`: the `VACUUM INTO` copy.

**Entry rule** _(builder-check call)_: for `formatVersion: 1`, the zip must contain exactly these two entries. Any other entry → `errors.backupInvalid`. A `formatVersion` higher than the app supports → `CONFLICT`, `errors.backupNewerFormat`. Future attachments therefore **require** a `formatVersion` bump, so an older app can never restore a backup and silently drop them.

Automatic and safety backups use the same naming with a suffix, so rotation can tell them apart without opening them. If a name already exists (two backups in the same minute), append `-2`, `-3`… so nothing is overwritten _(builder-check call)_:

- `mutumcash-auto-YYYY-MM-DD-HHmm.zip`
- `mutumcash-pre-restore-YYYY-MM-DD-HHmm.zip`

Manual backups have no suffix and are never rotated, whether the user saved them through the dialog or `backup.create` wrote them into the folder's backup directory.

### Backup folder layout

```
<backupDir>/                      default: userData/backups (per install)
  <folderId>/                     one per data folder backed up on this machine
    mutumcash-auto-2026-12-08-0912.zip
    mutumcash-pre-restore-2026-12-06-2103.zip
    mutumcash-backup-2026-12-01-1800.zip      ← from backup.create
```

`<folderId>` is the data folder's manifest `folderId`, so renaming or moving the data folder keeps its backups together. Settings shows the full path, so the user never needs to decode it.

### Core (`src/core/backup/`, Node only)

| Function                                                       | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createBackup(db, { outPath, kind, appVersion, folder, now })` | 1. `VACUUM INTO` a temp file next to `outPath`.<br>2. Read `dbSchemaVersion` from it and build the manifest.<br>3. Build the zip with `zipSync`.<br>4. Write it to `outPath.tmp`, then rename. A half-written zip never has the final name.<br>5. Delete the temp db.<br>Returns `{ path, createdAt, sizeBytes }`. Synchronous.                                                                                                                                                                                                               |
| `inspectBackup(zipPath, { workDir, appSchemaVersion })`        | 1. Unzip **only** `manifest.json` and `mutumcash.db`, refusing any other entry and any entry whose declared size exceeds a sane cap.<br>2. Check `format` and `formatVersion`.<br>3. Open the db **read-only**, run `PRAGMA integrity_check`, check that `__drizzle_migrations`, `accounts` and `transactions` exist.<br>4. `dbSchemaVersion` > `appSchemaVersion` → `CONFLICT`, `errors.backupNewerSchema`. The db is the source of truth, not the manifest.<br>Returns `{ manifest, extractedDbPath, counts: { accounts, transactions } }`. |
| `folderBackupDir(backupDir, folderId)`                         | `join(backupDir, folderId)`. Callers create it on demand before writing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `listBackups(dir)`                                             | Lists `mutumcash-*.zip` in the folder with `{ fileName, path, kind, createdAt, sizeBytes }`, newest first. `kind` and `createdAt` come from the file name, so listing never unzips. A missing `<folderId>` subfolder is an **empty list** (nothing backed up yet); a missing `backupDir` → `NOT_FOUND`, `errors.backupDirMissing`.                                                                                                                                                                                                            |
| `rotateBackups(dir)`                                           | Keeps the newest 10 `auto` in one `<folderId>` folder. Never touches `pre-restore`, manual or other files, nor other folders _(builder-check call)_.                                                                                                                                                                                                                                                                                                                                                                                          |
| `runAutoBackupOnce({ db, dir, appVersion, folder, now })`      | Does nothing while onboarding isn't done (`settings.get` is `null`: an empty database has nothing to protect). If the newest `auto` in `dir` is ≥ 24 h old, dated in the future, or missing, creates one and rotates. Returns `null` (nothing due), `{ ok: true, path }` or `{ ok: false, key, params }`.                                                                                                                                                                                                                                     |
| `startAutoBackup({ getTarget, intervalMs, onResult })`         | Like `watch.ts`. Runs `runAutoBackupOnce` at start and every hour against `getTarget()`, which returns the open session's `{ db, dir, folder }` or `null` (no folder open → skip). A thrown error never escapes the timer. Returns `stop`.                                                                                                                                                                                                                                                                                                    |

`appSchemaVersion` is `latestMigration(migrationsFolder)` from `src/core/folder/snapshot.ts`.

### Restore inside the folder session (`src/core/folder/session.ts`)

New method **`FolderSession.restore(validatedDbPath: string): Promise<void>`**. It reuses the swap mechanics of `resolveWithFolder` and is **serialized** with `resolveConflict` (one swap at a time; `close()` waits for it as it waits for a resolve).

1. **Preconditions.** Session not closed. Status is not `conflict` → else `AppError('CONFLICT', 'errors.restoreDuringConflict')` (the user resolves the conflict first). Clear the debounce/retry timers and await any in-flight publish.
2. **Prepare outside `work.db`.** Copy the validated db to `<cacheDir>/incoming.db`, then `openDb(incoming, migrationsFolder)` and close it. Migrations run here, so an old backup is upgraded — and a migration failure aborts **before** `work.db` is touched.
3. **Swap.** Stop the watcher, close the current connection (which checkpoints the WAL), rename `work.db` (+ `-wal`/`-shm` if present) to `work.db.before-restore`, rename `incoming.db` to `work.db`.
4. **Reopen.** `openDb(work.db)`. If it throws: close whatever opened, delete the new `work.db` and sidecars, rename `*.before-restore` back, reopen the old db, restart the watcher, and throw `AppError('INTERNAL', 'errors.restoreFailed')`. The session keeps working on the old data.
5. **Commit.** Point `this.currentDb` and `this.folder.db` at the new connection, delete `*.before-restore`, restart the watcher, call `onExternalChange` (renderer refetches).
6. **Publish.** `await this.publishNow()`. `state.json` still holds the old base, so the restored file counts as a local change and publishes as revision + 1. The publish result is reported through the normal status (`saved` / `error` with retries / `conflict` if another machine published meanwhile). Restore itself does **not** fail on a publish error: the restored data is safe in `work.db` and goes out on the next retry, exactly like any other edit.

**Crash recovery.** `openFolder` checks `<cacheDir>/work.db.before-restore` before `reconcile`:

- `work.db` missing → the crash came mid-swap: rename `*.before-restore` back. The restore is lost; the old data is intact.
- `work.db` present → the swap finished (the incoming file was already validated and migrated): delete the leftover. Reconcile sees a local change and publishes, as in step 6.

### Contract (`src/shared/api.ts`)

| Operation       | Input | Output                                          | Notes                                                                                                                                                                                                                        |
| --------------- | ----- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backup.create` | `{}`  | `{ path, createdAt, sizeBytes }`                | Writes a `manual` backup of the open data folder into its backup directory (`<backupDir>/<folderId>/`), named like an automatic one without a suffix. Not destructive. The AI can't open a save dialog, so this is its path. |
| `backup.list`   | `{}`  | `{ dir, isDefaultDir, backups: BackupEntry[] }` | The open folder's backups. Used by Settings for the last automatic backup and the restore list.                                                                                                                              |

**Handler context.** These two handlers need things that aren't in the db: the folder's backup directory, the folder identity, the app version and the clock. `invoke(db, name, input, ctx?)` gains an optional `HandlerContext { backupDir, isDefaultBackupDir, folder: { id, name }, appVersion, now }`; existing handlers ignore it. `registerIpc(ipcMain, getSession, getContext)` builds the context per request from the open session and `backup-config.json`. Without a context the backup handlers throw a plain `Error` (→ `INTERNAL`); with no folder open, `registerIpc` already answers `NO_FOLDER`. The stage-3 MCP/CLI builds the same context from its own folder.

**Backup preferences belong to this computer, not to the data** _(builder-check call)_. `backupDir` (absolute path, or `null` for the default) and `autoBackup` (boolean, default `true`) live in `userData/backup-config.json`, read and written by main. Not in the db's `settings` table and not in the contract:

- A restore must not change where backups go or switch automatic backups off.
- A data folder opened on another machine must not bring a backup path that doesn't exist there.
- The AI (stage 3) must not turn automatic backups off or redirect them, just as it can't restore.

### Main process

- **No change to startup order.** `FolderController.startup()` opens the most recent folder as today. The backup controller is created before it and starts its hourly timer; each tick asks for the open session and skips when there is none.
- **Session hooks.** `FolderController` gains `onSessionChange(session | null)` in its deps, called from `activateFolder` and after close/quit. The backup controller uses it to run an immediate auto-backup check when a folder opens, and to drop any held inspection when the folder changes.
- **Restore entry point.** `FolderController.restore(validatedDbPath, beforeSwap)` runs inside `runExclusive`, so it never races with open/close/switch. With no session → `NO_FOLDER`. It calls `beforeSwap(session)` (the safety backup) and then `session.restore(...)`.
- **Main-only IPC channels**, not under `api:` and not in the contract, so the AI can never reach them:
  - `backup:saveAs` opens a save dialog with the default name and calls `createBackup(kind: 'manual')` of the open folder to the chosen path. Returns the result, or `null` if cancelled.
  - `backup:getConfig` / `backup:setConfig` read and write `backup-config.json` (validated). Turning `autoBackup` on or off starts or stops the timer right away.
  - `backup:pickFolder` opens a folder dialog, validates it and saves it as `backupDir`. Cancelled → no change.
  - `backup:inspect` takes `{ path }` from the list, or `{ pick: true }` for a file dialog. It runs `inspectBackup` into a fresh temp dir under `userData/restore-inspect/` and returns a token, the manifest, the counts and `sameFolder` (manifest `folderId` equals the open folder's). Only the latest inspection is held.
  - `backup:restore` takes that token. It calls `FolderController.restore` with a `beforeSwap` that writes a `pre-restore` backup of the **current** data into the open folder's backup directory. If the safety backup fails, the restore **stops** (`errors.backupSafetyFailed`) and nothing changes. On success it deletes the inspection temp dir and returns `{ createdAt }` of the restored backup.
  - `backup:status` returns the last auto-backup result.
- **Auto-backup results:** kept in memory per session; a failure is pushed to the renderer once per session as a warning toast (`backup:changed` event), and Settings shows it persistently.

### Renderer

New **Backup** section in Settings (the app is behind the folder gate, so a folder is always open here):

```
Backup
  Automatic backups      [on]   Last: today 09:12 · 10 kept
  Folder                 ~/Library/Application Support/MutumCash/backups
                         [Change…]  [Use default]
  ⚠ Folder not available. Automatic backups are not being saved.   ← only on error

  [Back up now…]      [Restore…]

  Recent backups of “Finanças”
  Dec 8, 09:12   automatic      1.2 MB   [Restore]
  Dec 7, 08:55   automatic      1.2 MB   [Restore]
  Dec 6, 21:03   before restore 1.1 MB   [Restore]
```

- **Back up now…** → `backup:saveAs` → toast with the saved path.
- **Restore…** (file dialog) or a row's **Restore** → `backup:inspect` → confirmation dialog:

  > Replace all data in **Finanças** with the backup from **Dec 6, 21:03** (3 accounts, 412 transactions)?
  > Your current data will be saved first as a safety backup. The restored data will be saved to the data folder and reach your other computers.
  > _(only when `sameFolder` is false)_ ⚠ This backup came from another data folder (“Casa”).
  >
  > [Cancel] [Restore]

  A destructive-styled button calls `backup:restore`. On success: toast "Backup from <date> restored"; the data refetches through the existing `data:changed` event and the sync status shows the publish.

- Errors show the translated message: not a MutumCash backup, corrupt, newer version (update the app first), conflict pending (resolve it first), safety backup failed, restore failed.

### Stage 3 hook

MCP/CLI will open the same `work.db` as the app. Before stage 3 ships, restore must refuse while another process has it open (for example through the local publish lock the data-folder design already asks stage 3 to add). This stage leaves a single check point at the top of `FolderSession.restore` where that test goes.

### Tests

- **Core with temp dirs:**
  - `createBackup` produces a zip with exactly the two entries and a valid manifest (including `folderId`, `schemaVersion === dbSchemaVersion`). The extracted db has the same rows. It works while another connection holds an open write transaction, and with a path containing an apostrophe and unicode.
  - `inspectBackup` accepts an older-schema backup and refuses a newer schema, a newer `formatVersion`, a missing or invalid manifest, a corrupt db, a non-MutumCash SQLite file, a non-zip, and extra or oversized entries. Counts are right.
  - `listBackups` returns `[]` for a missing `<folderId>` subfolder and `backupDirMissing` for a missing `backupDir`.
  - `rotateBackups` keeps 10 auto and leaves pre-restore, manual, unrelated files and other folders alone.
  - Name collisions in the same minute get `-2`, `-3`… and nothing is overwritten.
  - Backup config: a missing `backup-config.json` gives the defaults; an invalid folder is refused.
  - `startAutoBackup` with a fake clock: creates a backup when none or the newest is over 24 h old or in the future, skips otherwise, skips when `getTarget()` is `null`, reports a missing folder through `onResult`, never throws out of the timer.
- **FolderSession.restore** (real temp folder created with `createFolder`):
  - Happy path: data replaced, `onExternalChange` called, a new revision published whose db has the restored rows, `work.db.before-restore` gone.
  - Older-schema backup is migrated before the swap.
  - A file that fails `openDb` after the swap (injected) → old data back, session still usable, `errors.restoreFailed`.
  - Status `conflict` → `errors.restoreDuringConflict`, nothing changed.
  - Publish failing (folder unavailable) → restore resolves, status `error`, restored data stays in `work.db`.
  - Serialized with `resolveConflict` and `close`.
  - `openFolder` crash recovery: leftover `*.before-restore` with and without `work.db`.
- **Contract:** `backup.create` and `backup.list` through `invoke` with a context. No `restore` operation and no backup-preference operation exists in `api` (the test asserts it).
- **Main:** backup controller with injected dialogs and a fake `FolderController`: safety backup failure → nothing swapped; stale token refused; `NO_FOLDER` with no session; `onSessionChange` triggers an auto check.
- **i18n:** all new keys exist in en, pt-BR and es (existing locale-completeness test).

### Acceptance

- `npm run verify` passes.
- "Back up now…" saves a zip that opens in any unzip tool and contains `manifest.json` and `mutumcash.db`.
- Opening a folder with no automatic backups creates one in `<backupDir>/<folderId>/`. Reopening within 24 h creates none. After the 11th, the oldest automatic backup is gone. Opening a second folder creates its own subfolder.
- Pointing the backup folder to a removable disk and unplugging it shows the warning in Settings and a toast. Plugging it back in makes the next hourly check succeed.
- Restoring an older backup:
  - shows the confirmation with the counts;
  - writes a `pre-restore` zip;
  - shows the restored data **without restarting** and a success toast;
  - the sync status goes `saving` → `saved`, and the data folder's manifest revision went up by one.
- On a second machine with the same data folder, reopening it shows the restored data.
- Restoring the `pre-restore` zip brings the previous data back.
- A backup from a newer schema, a random zip or a truncated file is refused at inspection, and nothing changes.

## Left to the builder

- The exact shape of `HandlerContext` and how main builds it per request.
- The size cap for zip entries and temp-dir locations (inside `userData` is fine).
- How the renderer learns about auto-backup failures (an IPC event, or a field returned by a status call).
- Visual details of the Backup section within the sketch.
- The exact i18n key names.
