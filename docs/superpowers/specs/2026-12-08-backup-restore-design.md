# Design — Backup and restore (stage 2)

Date: 2026-12-08 · Builds on: [foundation design](archived/2026-12-08-fundacao-contas-lancamentos-design.md) (section "Etapa 2"), [i18n design](archived/2026-12-08-i18n-design.md), [ARCHITECTURE.md](../../../ARCHITECTURE.md)

## Intent

All of a user's financial data lives in a single SQLite file on their computer. If something goes wrong, they can lose all of it: they delete something by mistake, the database gets corrupted, or they want to undo a bad restore. MutumCash needs to protect that data in two ways:

1. **Manual backup:** the user saves a single `.zip` wherever they want, and can later **restore** the app from it.
2. **Automatic backup:** the app protects itself without the user remembering. It keeps a rolling set of daily backups in a folder. By default the folder is local, and the user can point it to a synced or external folder (iCloud Drive, Dropbox, an external disk) to also be covered if the computer is lost.

## Goals

1. **"Back up now…"**: write a single `mutumcash-backup-YYYY-MM-DD-HHmm.zip` to a location the user picks, with a consistent copy of the database and a `manifest.json`. It is safe to run while the app is in use.
2. **Automatic daily backups** into a backup folder, at most one per 24 h, keeping the newest **10** automatic ones.
3. **Backup folder** defaults to `userData/backups`. The user can change it in Settings. If the folder is missing or not writable, the app **warns visibly** and never fails silently.
4. **Restore** from a `.zip`, picked from a file dialog or from the list of backups in the backup folder:
   - The app validates the file before touching anything.
   - The user confirms on a screen that shows what will be restored.
   - The app writes a **safety backup** of the current data first.
   - The app swaps the database on a **relaunch**.
   - If the swap fails, the old data comes back.
5. Backups made by an older app (older schema) are accepted and migrated. Backups from a **newer** schema are refused.
6. **Creating a backup is a contract operation**, so the AI can use it in stage 3. **Restore is not** in the contract, and the AI cannot reach it.
7. All user-facing text goes through i18n keys (en, pt-BR, es), and core errors are `AppError(code, key, params)`.

## Non-goals

- Cloud upload or any network transfer. Off-machine protection comes only from the user choosing a synced or external folder.
- Encrypting or password-protecting the zip.
- Partial restore or merging a backup into the current data. Restore always replaces everything.
- CSV/OFX export.
- Configurable frequency or retention. These are fixed at daily and 10. They can become settings later.
- Detecting MCP/CLI processes that have the database open. Those processes don't exist yet, see "Stage 3 hook".

## Anti-goals (failure even if it "works")

- A restore that leaves the user with **no usable data**: half-swapped files, a database that won't open, and no way back.
- Overwriting the database file while a connection has it open. In WAL mode this corrupts it.
- Automatic backups that silently stop working, for example because an external disk is unplugged, while the user believes they're protected.
- Accepting a backup the app can't actually understand, such as a newer schema or a corrupt file, and discovering that only after the swap.
- Automatic rotation deleting a backup the user saved by hand somewhere else, or deleting a safety backup.

## Constraints

- Everything from the foundation and i18n specs holds:
  - `src/core` and `src/shared` never import electron, and `src/shared` has no Node imports.
  - The renderer only talks to `window.api`.
  - `invoke` returns `Result` and never throws.
  - Handlers are **synchronous**.
- **Depends on `feat/i18n` being merged into `main` first.** This work needs `AppError(code, key, params)`, the locale files, `settings.get` (to know whether onboarding is done) and the Settings screen. Implementation branches from `main` after that merge and plans against the code as merged, not against the i18n spec.
- Quality bar: `npm run verify` (typecheck + oxlint `--deny-warnings` + oxfmt + coverage ≥ 80 %).
- Packaging fuses: `runAsNode: false`. `app.relaunch()` works with the packaged binary.
- New dependency: **`fflate`** (pure JS zip).

## Approaches considered

**How restore swaps the database** (user's pick: A)

- **A. Chosen: swap on relaunch.**
  1. Validate the zip in a temp folder, with no restart.
  2. Write the safety backup.
  3. Stage the validated file as a "pending restore".
  4. `app.relaunch()`. At startup, before any connection opens, move the files and run migrations as usual.

  Core, IPC and the watcher stay unchanged, and no request is in flight during the swap. If opening the restored file fails, the old file is moved back before any connection exists. The cost is that the window closes and reopens for a second or two.

- B. Rejected: hot swap without restart. Close the connection, swap the file, reopen, rebind IPC and the watcher, and clear the renderer cache. The `Db` would become a mutable reference, requests arriving mid-swap would need holding, and a failure mid-way leaves the app with no open database. It means more code and more tests for a rare operation.
- Rejected: copying tables from the backup into the open connection. This is fragile with every future migration.
- Rejected: overwriting the file while it is open. This corrupts the database in WAL mode.

**Where automatic backups go** (user's pick)

- **Chosen:** a local folder by default (`userData/backups`), changeable in Settings to any folder, with a visible warning when it is unavailable.
- Rejected: forcing the user to pick a synced folder up front. That adds friction on first run, and many users never configure it.

**How the consistent copy is made** (builder's call, deviates from the foundation note)

- **Chosen: `VACUUM INTO '<tmp file>'`.** It is synchronous, so the backup operation fits the synchronous `invoke`/handlers contract that the AI path uses. It runs as a read transaction, which is consistent in WAL mode alongside other connections. It produces a compact, self-contained file with no `-wal`.
- Rejected: `db.backup()` from better-sqlite3. It is asynchronous (returns a Promise), so `invoke` and every channel would have to become async just for this operation.

## Design

### Backup file format

A zip named `mutumcash-backup-YYYY-MM-DD-HHmm.zip` (local time) containing exactly:

- `manifest.json`:
  ```json
  {
    "format": "mutumcash-backup",
    "formatVersion": 1,
    "appVersion": "1.0.0",
    "schemaVersion": 3,
    "createdAt": "2026-12-08T14:30:00.000Z",
    "kind": "manual"
  }
  ```
  - `kind` is `manual`, `auto` or `pre-restore`.
  - `schemaVersion` is the number of rows in `__drizzle_migrations` at backup time.
- `mutumcash.db`: the `VACUUM INTO` copy.

**Entry rule** _(builder-check call)_: for `formatVersion: 1`, the zip must contain exactly these two entries. Any other entry → refused as `errors.backupInvalid`. A `formatVersion` higher than the app supports → `CONFLICT`, `errors.backupNewerFormat`. Future attachments therefore **require** a `formatVersion` bump, so an older app can never restore a backup and silently drop its attachments.

Automatic and safety backups in the backup folder use the same naming with a suffix, so rotation can tell them apart without opening them. If a name already exists (two backups in the same minute), append `-2`, `-3`… so nothing is overwritten _(builder-check call)_:

- `mutumcash-auto-YYYY-MM-DD-HHmm.zip`
- `mutumcash-pre-restore-YYYY-MM-DD-HHmm.zip`

Manual backups have no suffix and are never rotated, whether the user saved them through the dialog or `backup.create` wrote them into the backup folder.

### Core (`src/core/backup/`, Node only)

| Function                                                     | Does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `createBackup(db, { outPath, kind, appVersion, now })`       | 1. `VACUUM INTO` a temp file next to `outPath`.<br>2. Build the zip with `zipSync`.<br>3. Write it to `outPath.tmp`, then rename. A half-written zip never has the final name.<br>4. Delete the temp db.<br>Returns `{ path, createdAt, sizeBytes }`.                                                                                                                                                                                                                                              |
| `inspectBackup(zipPath, { workDir, appSchemaVersion })`      | 1. Unzip **only** `manifest.json` and `mutumcash.db` (ignore other entries, and refuse an entry whose declared size exceeds a sane cap).<br>2. Check `format` and `formatVersion`.<br>3. Open the db **read-only** and run `PRAGMA integrity_check`.<br>4. Count `__drizzle_migrations`. More than the app's count → `CONFLICT`, `errors.backupNewerSchema`. The real db is the source of truth, not the manifest.<br>Returns `{ manifest, extractedDbPath, counts: { accounts, transactions } }`. |
| `listBackups(dir)`                                           | Lists `mutumcash-*.zip` in the folder with `{ fileName, path, kind, createdAt, sizeBytes }`, newest first. `kind` and `createdAt` come from the file name, so listing never unzips. A missing folder → `NOT_FOUND`, `errors.backupDirMissing`.                                                                                                                                                                                                                                                     |
| `rotateBackups(dir)`                                         | Keeps the newest 10 `auto`. Never touches `pre-restore`, manual or other files. Safety backups are the only copy of replaced data and restores are rare, so they are never deleted automatically _(builder-check call)_.                                                                                                                                                                                                                                                                           |
| `stagePendingRestore(extractedDbPath, pendingDir)`           | Copies the validated db to `pendingDir/mutumcash.db` and writes `pendingDir/pending.json` (source file name, createdAt) **last**, as the commit marker.                                                                                                                                                                                                                                                                                                                                            |
| `applyPendingRestore(dbPath, pendingDir)`                    | Runs at startup before `openDb`. No marker → no-op. Otherwise:<br>1. Rename `dbPath` (+ `-wal`, `-shm` if present) to `*.before-restore`.<br>2. Move the pending db into place.<br>Returns a handle with `commit()` (delete `*.before-restore` and the marker) and `rollback()` (move them back, delete the pending files and the marker). The marker stays until one of them runs, so a crash mid-startup is resumed or rolled back on the next start.                                            |
| `startAutoBackup({ db, getDir, now, intervalMs, onResult })` | Like `watch.ts`. Does nothing while onboarding isn't done (`settings.get` is `null`: an empty database has nothing to protect). Otherwise checks at start and then every hour. If the newest `auto` backup in the folder is older than 24 h, or there is none, it creates one, rotates, and reports `{ ok, path }` or `{ ok: false, error }` through `onResult`. A thrown error never escapes the timer. Returns `stop`.                                                                           |

`appSchemaVersion` is the number of entries in the migrations journal (`meta/_journal.json`) in `migrationsFolder`.

### Contract (`src/shared/api.ts`)

New operations (English descriptions, like the rest after i18n):

| Operation       | Input | Output                                          | Notes                                                                                                                                                                               |
| --------------- | ----- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `backup.create` | `{}`  | `{ path, createdAt, sizeBytes }`                | Writes a `manual`-kind backup **into the backup folder**, named like an automatic one but without a suffix. Not destructive. This is what the AI uses: it can't open a save dialog. |
| `backup.list`   | `{}`  | `{ dir, isDefaultDir, backups: BackupEntry[] }` | Used by Settings to show the last automatic backup and the restore list.                                                                                                            |

**Backup preferences belong to this computer, not to the data** _(builder-check call)_. `backupDir` (absolute path, or `null` for the default) and `autoBackup` (boolean, default `true`) live in a small per-install file, `userData/backup-config.json`, read and written by main. They are **not** in the database's `settings` table and **not** in the contract. Reasons:

- A restore must not change where backups go or switch automatic backups off. Otherwise the safety backup could land in a folder the restored app no longer lists, and a backup made with automatic backups off would turn them off silently.
- A backup from another computer would bring back a folder path that doesn't exist there.
- The AI (stage 3) must not be able to turn automatic backups off or redirect them, just as it can't restore.

Core gets the folder as a parameter: `backup.create` and `backup.list` handlers receive the current backup folder and app version from main through the handlers' context. The exact mechanism is left to the builder. Validating a new folder (exists, is a directory, writable → else `errors.backupDirInvalid`) is a core function that main calls.

### Main process

- **Startup order** (`src/main/index.ts`):
  1. `applyPendingRestore` runs, then `openDb` (migrations run here).
  2. If a restore was pending and `openDb` throws, the app calls `rollback()`, reopens the old db and shows a translated error.
  3. If it succeeds, the app calls `commit()` and tells the renderer to show "Backup from <date> restored".
  4. Then it starts `startAutoBackup` (only if `autoBackup` is on in `backup-config.json`), the IPC and the watcher, as today.
- **Main-only IPC channels**, not under `api:` and not in the contract, so the AI can never reach them:
  - `backup:saveAs` opens a save dialog with the default name and calls `createBackup(kind: 'manual')` to the chosen path. Returns the result, or `null` if cancelled.
  - `backup:getConfig` / `backup:setConfig` read and write `backup-config.json` (`{ backupDir, autoBackup }`, validated). Turning `autoBackup` on or off starts or stops the timer right away.
  - `backup:pickFolder` opens a folder dialog, validates the folder and saves it as `backupDir`. Cancelled → no change.
  - `backup:inspect` takes a `{ path }` from the list, or `{ pick: true }` to open a file dialog. It calls `inspectBackup` into a fresh temp dir and returns the manifest and counts. It holds the extracted file for the next step.
  - `backup:restore` takes the inspection token returned above. It writes a `pre-restore` backup into the backup folder, then `stagePendingRestore`, then `app.relaunch()` and `app.quit()`. `before-quit` closes the db cleanly, which checkpoints the WAL. If the safety backup fails, the restore **stops** with an error.
- **Auto-backup results:** the app keeps the last result in memory. A failure is sent to the renderer once per session as a warning toast, and Settings shows it persistently.

### Renderer

New **Backup** section in the Settings screen from i18n:

```
Backup
  Automatic backups      [on]   Last: today 09:12 · 10 kept
  Folder                 ~/Library/Application Support/MutumCash/backups
                         [Change…]  [Use default]
  ⚠ Folder not available. Automatic backups are not being saved.   ← only on error

  [Back up now…]      [Restore…]

  Recent backups in this folder
  Dec 8, 09:12   automatic     1.2 MB   [Restore]
  Dec 7, 08:55   automatic     1.2 MB   [Restore]
  Dec 6, 21:03   before restore 1.1 MB  [Restore]
```

- **Back up now…** → `backup:saveAs` → toast with the saved path.
- **Restore…** (file dialog) or a row's **Restore** → `backup:inspect` → confirmation dialog:

  > Replace all current data with the backup from **Dec 6, 21:03** (3 accounts, 412 transactions)?
  > Your current data will be saved first as a safety backup. MutumCash will restart.
  >
  > [Cancel] [Restore and restart]

  A destructive-styled button calls `backup:restore`.

- Inspection errors show the translated message: not a MutumCash backup, corrupt, or from a newer version (update the app first).

### Stage 3 hook

Before stage 3 ships, restore must refuse while another MutumCash process (MCP/CLI) has the database open, for example through a lock or heartbeat file those processes maintain. This stage leaves a single check point in `backup:restore` where that test goes.

### Tests

- **Core with temp dirs:**
  - `createBackup` produces a zip with exactly the two entries and a valid manifest. The extracted db has the same rows. It works while another connection holds an open write transaction (consistency).
  - `inspectBackup` accepts an older-schema backup and refuses a newer schema, a newer `formatVersion`, a missing or invalid manifest, a corrupt db, a non-zip, and extra or oversized entries. Counts are right.
  - `rotateBackups` keeps 10 auto and leaves pre-restore, manual and unrelated files alone.
  - Name collisions in the same minute get `-2`, `-3`… and nothing is overwritten.
  - `applyPendingRestore` is a no-op without a marker, swaps with a marker, `rollback()` restores the original files including `-wal`/`-shm`, `commit()` removes `*.before-restore` and the marker, and a leftover marker after a simulated crash is handled on the next call.
  - Backup config: a missing `backup-config.json` gives the defaults; an invalid folder is refused.
  - `startAutoBackup` uses a fake clock: it creates a backup when there is none or the newest is over 24 h old, skips otherwise, reports a missing folder through `onResult`, and never throws out of the timer.
- **Contract:** `backup.create` and `backup.list` through `invoke`. No `restore` operation and no backup-preference operation exists in `api` (the test asserts it).
- **Main:** the restore orchestration with injected dialog and relaunch functions. If the safety backup fails, nothing is staged.
- **i18n:** all new keys exist in en, pt-BR and es (covered by the existing locale-completeness test).

### Acceptance

- `npm run verify` passes.
- "Back up now…" saves a zip that opens in any unzip tool and contains `manifest.json` and `mutumcash.db`.
- On a fresh start with no automatic backups, one appears in the backup folder. Restarting within 24 h creates no new one. After the 11th, the oldest automatic backup is gone.
- Pointing the folder to a removable disk and unplugging it shows the warning in Settings and a toast. Plugging it back in makes the next hourly check succeed.
- Restoring an older backup:
  - shows the confirmation with the counts;
  - writes a `pre-restore` zip;
  - restarts;
  - shows the restored data and a success toast.
- Restoring the `pre-restore` zip brings the previous data back.
- A backup from a newer schema, a random zip or a truncated file is refused at inspection, and nothing changes.

## Left to the builder

- How main injects the default backup folder (and app version) into core handlers.
- The size cap for zip entries and the temp-dir locations (inside `userData` is fine).
- How the renderer learns about "restored" and auto-backup failures at startup (an IPC event, or a field returned by a status call).
- Visual details of the Backup section within the sketch.
- The exact i18n key names.
