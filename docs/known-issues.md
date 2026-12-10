# Known issues and open follow-ups

Found on 2026-12-09 while auditing the archived plans (foundation, i18n, theme toggle, data folder, backup/restore, MCP/local AI) against `dev`. The confirmed bugs from that audit were fixed in commits `68f9c6d`, `b95c887`, `26a98ab` and `b4219fb`. The items below were left open on purpose. Each one needs a decision or more design work.

## Data folder

### 1. A publish interrupted between the two renames leaves the folder stuck on "still syncing" (most serious)

- **Where:** `src/core/folder/publish.ts` (rename of `mutumcash.db`, then of `mutumcash.json`) and `src/core/folder/open.ts` (`validateAndSyncFolder`, SHA-256 check).
- **Problem:** if the process dies after `mutumcash.db` is renamed but before `mutumcash.json` is, the folder holds db N+1 with manifest N. Two ways this can happen:
  - a crash or power loss;
  - quitting after the 10 s close timeout, while the publish is still running.
- Every later open, on any machine, gets a hash mismatch and asks "still syncing". Retrying does not help. The spec assumed this mismatch would only last a moment.
- **Possible fixes:**
  - When the mismatch persists and the local `state.json` for that `folderId` has `baseRevision === manifest.revision`, compare the folder db's hash with a snapshot of the local `work.db`. If they match, finish the publish by writing manifest N+1.
  - More general: record a `pendingSha256` in the manifest or state before renaming the db.

### 2. A publish can start in the middle of a database swap

- **Where:** `src/core/folder/session.ts` (`publishNow`, `doResolveConflict`, `doRestore`).
- **Problem:** during a conflict resolution or a restore, a "Save to folder now" or a retry timer can still start a publish:
  - while the db is closed, the publish fails, sets the status to `error` and schedules another retry;
  - with the old db, it can report `conflict` after `resolveWithFolder` has already set `saved`.
- IPC operations in that window also hit a closed db.
- **Fix:** have `publishNow` / `publishLatest` wait for `inFlightSwap`, and have `doPublish` return early while the status is `conflict`.

### 3. No prompt when the final publish fails on close

- **Where:** `src/main/folder-controller.ts` (`closeInternal`).
- **Spec:** "If the publish fails, ask: Couldn't save… Close anyway?"
- **Code:** it only asks when the status was _already_ `error` or `conflict`. If the status is `saved` with a pending change and the folder has just disappeared, `session.close()` returns `published: false` and the folder closes without asking. No data is lost because it stays in the local working copy.
- **Fix:** run the final publish first, then ask if the result is neither published nor unchanged, and only then release the session.

### 4. Raw error text reaches the user without translation

- `src/renderer/src/lib/folder.ts` (`runFolderAction`) shows `e.message` in a toast. That message is Electron's "Error invoking remote method…" wrapper plus core text such as "Cannot use folder: … SHA-256 mismatch" (`session.ts`).
- `FolderStatus` shows `status.reason` as-is in the error tooltip.
- `handleActionError` in `src/main/index.ts` shows raw messages, and so does the hard-coded `Startup failed:` dialog.
- **Fix:** throw `AppError` with i18n keys, and translate known error kinds before showing them.

### 5. `createFolder` and `importLegacy` can still throw past the controller

- **Where:** `src/main/folder-controller.ts` (`createOrMigrate`).
- `openFolder` is now wrapped (`tryOpenFolder`) so that fs errors become a translated error instead of an unhandled rejection. Creating a folder and moving legacy data still have the old pattern, so an fs error there shows up as a raw rejection.

## Backup / restore

### 6. The backup context is built on every IPC request

- **Where:** `src/main/ipc.ts` (`getContext?.(session)`) and `src/main/backup.ts` (`context()`).
- **Problem:** the context is built for every `api:*` call, not just backup operations. With the default dir it runs `mkdirSync` each time. If that throws, the handler rejects with a raw error instead of returning a `Result`, and _every_ operation fails. This breaks the rule that invoke always returns a `Result`.
- **Fix:** catch errors in `context()`, or resolve the backup dir lazily inside the backup handlers.

### 7. Rollback edge cases

- `src/core/folder/session.ts` (restore rollback): if reopening the _old_ db also throws, `currentDb` is left as a closed connection. Wrap that call and set the status to `error`.
- `src/core/folder/open.ts` (crash recovery): `work.db.before-restore` is deleted whenever `work.db` exists. If the crash happened during a rollback, the broken file is kept and the good one is deleted. Very unlikely. Check that `work.db` opens before deleting the leftover file.

### 8. `backup:inspect` accepts any path

- **Where:** `src/main/backup.ts`.
- The path is supposed to come from the backup list, but nothing checks that it is inside `<backupDir>/<folderId>/`. The risk is low because the renderer is trusted. This is optional hardening.

### 9. `restore-inspect` is never cleaned at startup

- Databases extracted under `userData/restore-inspect/` (up to 2 GB) are removed on the next inspect, on a session change or on `stop()`. Leftovers from a crash are never removed, and cancelling the dialog keeps the extracted db until one of those events happens.
- **Fix:** clear `inspectRoot` in `createBackupController` or in `start()`.

## MCP / local AI

### 10. The headless lock still leaves a small race with restore

- **Where:** `src/main/headless.ts`.
- The agent lock is now taken before the db is opened, and the before-restore marker is checked again after locking. A restore that passed its `liveAgents` check just before the lock was written could still rename `work.db` afterwards. Closing the race completely needs a shared lock that the app takes too.

### 11. Unknown `accountId` is handled inconsistently

- `summary.month` throws `NOT_FOUND`, but `transactions.list` and `transactions.search` return an empty list. AI clients see different behaviour for the same mistake. Either call `getAccountOrThrow` when `accountId` is given, or document that an empty result is intentional.

## Renderer

### 12. Form error fallbacks

- `AccountForm.tsx` and `TransactionForm.tsx`: `validation.invalidField` rendered without a `field` param would show the raw `{{field}}`, and a zod message that isn't a key gives an empty error line. Neither can happen with today's controls. Fall back to `t('validation.invalidInput')` when `translateKey` returns `undefined`.

### 13. Settings only reset the currency after a blocked currency change

- `src/renderer/src/routes/settings.tsx`: the i18n plan says the fields go back to their saved values. Only the currency does, and a test asserts that behaviour. Decide whether the plan's wording or the code wins.

## Missing tests

- `inspectBackup` accepting a backup with an older schema. It is only covered at the session level, in `tests/core/folder/restore.test.ts`.
- Two real connections updating the same file without `SQLITE_BUSY`. Today only spy tests check for `behavior: 'immediate'`.
- The `dbSchemaVersion(folder db) > latestMigration` branch of `resolveWithFolder`.

## Environment note

The main checkout's `node_modules` was missing `@modelcontextprotocol/sdk`. The pre-push typecheck fails there until you run `npm install`.
