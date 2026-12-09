# Data Folder Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The app stores its data in any folder the user picks (OneDrive included). It works on a local copy and publishes consistent snapshots into the folder, with a start screen, a native File menu, a sync status indicator, lock/conflict protection and migration of existing data.

**Architecture:** All folder logic is plain Node in `src/core/folder/` (manifest, lock, recents, snapshot, create, publish, open/reconcile, legacy import, and a `FolderSession` that owns the open db, debounced publishing and heartbeat), so stage 3 MCP/CLI can reuse it. `src/main/` only adds native dialogs (through an injected `ask` callback), the menu, IPC (`api:*` now resolves the db through the session, and there are new `folder:*` channels) and an i18n instance. The renderer gains a `FolderGate` (start screen) in front of the existing i18n `StartupGate`, plus a status indicator in the sidebar footer.

**Tech Stack:** Electron 45, better-sqlite3 (`db.backup()`), Drizzle migrations, Node `fs/promises` + `crypto`, i18next (shared locale files), React 19 + shadcn/ui, Vitest (node + jsdom projects), Testing Library.

**Spec:** [docs/superpowers/specs/2026-12-08-data-folder-design.md](../specs/2026-12-08-data-folder-design.md)

## Global Constraints

- **Base:** build on top of `feat/i18n` once it's merged into `main` (the spec says "built after `feat/i18n` merges"). Before Task 1, rebase this branch onto `main`. If `feat/i18n` isn't merged yet, stop and tell the user.
- Folder file names, exactly: `mutumcash.db`, `mutumcash.json`, `mutumcash.lock.json`, `backups/`. Temp files are `<name>.tmp` in the same directory, renamed into place.
- Local state in `userData`: `machine.json`, `recent.json`, `folders/<folderId>/work.db`, `folders/<folderId>/state.json`. Legacy file: `userData/mutumcash.db`, renamed to `mutumcash.db.migrated` after import (never deleted).
- `MANIFEST_FORMAT = 1`. `RECENT_MAX = 10`.
- Timings (from the spec's ranges): `PUBLISH_DEBOUNCE_MS = 5_000`, `HEARTBEAT_MS = 60_000`, `STALE_LOCK_MS = 15 * 60_000`, retry backoff starts at 5 s, doubles, caps at 5 min, `QUIT_TIMEOUT_MS = 10_000`. Put them in `src/core/folder/constants.ts`.
- The published `mutumcash.db` is always `journal_mode=DELETE`. `work.db` stays WAL (the existing `openDb`).
- A folder never gets overwritten when its manifest diverged from the local base. The losing side always lands in `backups/mutumcash-conflito-<machineName>-<AAAA-MM-DD-HHmm>.db` first.
- No offline mode: if a folder can't be reached at open time, it doesn't open.
- `src/core/**` never imports `electron` (`tests/core/no-electron.test.ts`). `src/main/menu.ts` and `src/main/i18n.ts` don't import `electron` either; Electron objects are injected so they stay unit-testable.
- No hard-coded user-facing strings: every new string is a key in `src/shared/locales/{en,pt-BR,es}.json` (English is the source). The Portuguese in the spec is illustrative.
- No new runtime dependencies.
- `npm run verify` passes (typecheck, `oxlint --deny-warnings`, `oxfmt --check`, coverage ≥ 80%). Add the new testable renderer files to `coverage.include` in `vitest.config.mts`.
- Commit after each task (the user commits mid-work too: always commit only your own files).

## Review Focus

- The folder disappears **while open** (OneDrive signed out, drive unmounted): the app keeps working, the status shows the error, retries back off, and nothing in `work.db` is lost. → Task 6 test `publish failure keeps local data and retries with backoff`.
- The user picks a folder that is non-empty but isn't a data folder (e.g. their Documents), for "Create" or for "Open": refused with a message, and nothing gets written into it. → Task 3 test `createFolder refuses a non-empty folder and writes nothing`, Task 4 test `rejects a folder without manifest`.
- The same folder path is opened again from Recents while it's already open: no-op, no second lock or session. → Task 8 test `opening the already-open folder is a no-op`.
- Quit while a publish is in flight or the folder is slow: quit waits at most `QUIT_TIMEOUT_MS`, then quits, and the next launch publishes the pending change (reconcile row "same revision, local changed"). → Task 6 test `close() resolves after timeout even if publish hangs`, Task 4 row test.
- `recent.json` / `state.json` / `machine.json` corrupt or hand-edited: treated as missing (recents empty, cache rebuilt from folder, new machine id), never a crash. → Task 1 tests `corrupt files read as missing`.

---

### Task 1: Folder primitives (constants, atomic I/O, hash, machine, recents, manifest, lock)

**Files:**

- Create: `src/core/folder/constants.ts`, `src/core/folder/fsutil.ts`, `src/core/folder/machine.ts`, `src/core/folder/recent.ts`, `src/core/folder/manifest.ts`
- Test: `tests/core/folder/primitives.test.ts`

**Interfaces:**

- Produces:
  - `constants.ts`: the timing constants above, plus `DB_FILE = 'mutumcash.db'`, `MANIFEST_FILE = 'mutumcash.json'`, `LOCK_FILE = 'mutumcash.lock.json'`, `BACKUPS_DIR = 'backups'`, `MANIFEST_FORMAT = 1`, `RECENT_MAX = 10`.
  - `fsutil.ts`: `writeFileAtomic(path: string, data: string | Buffer): Promise<void>` (write `path + '.tmp'`, fsync, rename), `copyFileAtomic(src: string, dest: string): Promise<void>`, `sha256File(path: string): Promise<string>` (streaming, hex), `readJson<T>(path: string, parse: (x: unknown) => T | null): Promise<T | null>` (missing, unreadable, non-JSON or `parse` → null all return null), `isEmptyDir(path: string): Promise<boolean>`, `exists(path: string): Promise<boolean>`.
  - `machine.ts`: `type Machine = { machineId: string; machineName: string }`; `loadMachine(userData: string, hostname: string): Promise<Machine>` (creates `machine.json` with `crypto.randomUUID()` when it's missing or corrupt; the name always comes from `hostname`).
  - `recent.ts`: `type RecentEntry = { path: string; name: string; folderId: string; lastOpenedAt: string }`; `readRecents(userData): Promise<RecentEntry[]>`, `touchRecent(userData, entry: Omit<RecentEntry,'lastOpenedAt'>, now: Date): Promise<RecentEntry[]>` (moves to the front, dedupes by `folderId` **and** by `path`, caps at `RECENT_MAX`), `removeRecent(userData, path): Promise<RecentEntry[]>`, `clearRecents(userData): Promise<void>`.
  - `manifest.ts`:
    ```ts
    type Manifest = {
      format: number; folderId: string; revision: number;
      schemaVersion: number; appVersion: string; publishedAt: string;
      publishedBy: Machine; sha256: string;
    };
    type Lock = { machineId: string; machineName: string; openedAt: string; heartbeatAt: string };
    readManifest(folder: string): Promise<{ kind: 'ok'; manifest: Manifest } | { kind: 'missing' } | { kind: 'invalid' } | { kind: 'newerFormat' }>;
    writeManifest(folder: string, m: Manifest): Promise<void>;   // atomic
    readLock(folder: string): Promise<Lock | null>;
    writeLock(folder: string, l: Lock): Promise<void>;           // atomic
    removeLock(folder: string, machineId: string): Promise<void>; // only removes our own lock
    isLockFresh(l: Lock, now: Date): boolean;                    // now - heartbeatAt < STALE_LOCK_MS
    ```
    `schemaVersion` is a number: the `when` of the newest migration journal entry (see Task 2). This is a builder's call; the spec said "migration tag".

- [ ] **Step 1: Write the failing tests** in `tests/core/folder/primitives.test.ts`, using a fresh `mkdtemp` directory per test:
  - `writeFileAtomic leaves no .tmp and replaces content`
  - `corrupt files read as missing`: write `{` to `recent.json`, `machine.json`, `mutumcash.json`. Expect `readRecents` → `[]`, `loadMachine` → a new uuid (and the file gets rewritten with it), `readManifest` → `{ kind: 'invalid' }`.
  - `readManifest returns missing / newerFormat`: no file → `missing`; `format: 2` → `newerFormat`.
  - `manifest round-trips`
  - `touchRecent dedupes and caps at 10`: 12 distinct entries → length 10, newest first; touching an existing `folderId` with a new path → one entry with the new path.
  - `removeLock only removes our own lock`
  - `isLockFresh boundary`: heartbeat 14 min ago → true; 16 min ago → false.
  - `sha256File matches crypto of the bytes`
- [ ] **Step 2:** Run `npm test -- tests/core/folder/primitives.test.ts`. Expected: FAIL (modules missing).
- [ ] **Step 3:** Implement the five files with the interfaces above. Validate JSON with small zod schemas (zod is already a dependency) in `readJson` parsers.
- [ ] **Step 4:** Run the same command. Expected: PASS. Also run `npm test -- tests/core/no-electron.test.ts`: PASS.
- [ ] **Step 5:** Commit: `feat(core): folder primitives (manifest, lock, recents, machine, atomic io)`.

---

### Task 2: Snapshot and schema version

**Files:**

- Create: `src/core/folder/snapshot.ts`
- Test: `tests/core/folder/snapshot.test.ts`

**Interfaces:**

- Consumes: `sha256File` (Task 1), `openDb` / `Db` (`src/core/db/client.ts`).
- Produces:
  - `snapshotDb(db: Db, dest: string): Promise<string>`: `await db.$client.backup(dest)`, then opens `dest` with `better-sqlite3`, sets `journal_mode = DELETE`, closes it, and returns `sha256File(dest)`.
  - `latestMigration(migrationsFolder: string): number`: max `entries[].when` from `<folder>/meta/_journal.json`.
  - `dbSchemaVersion(file: string): number`: opens read-only and returns `max(created_at)` from `__drizzle_migrations`, or `0` if the table is missing.

- [ ] **Step 1: Write the failing tests:**
  - `snapshot hash is stable without changes`: `openDb(tmp/work.db, 'drizzle')`, snapshot twice into two files → equal hashes; run `PRAGMA wal_checkpoint(TRUNCATE)` and snapshot again → still equal. (This was checked empirically while planning: same content, same bytes.)
  - `snapshot hash changes after a write`: insert an account → a different hash.
  - `snapshot is journal_mode delete`: open the snapshot and expect `pragma journal_mode` to be `'delete'`; no `-wal` file next to it.
  - `schema versions match after migrate`: `dbSchemaVersion(work.db) === latestMigration('drizzle')`.
- [ ] **Step 2:** Run `npm test -- tests/core/folder/snapshot.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `snapshot.ts`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): consistent db snapshot and schema version helpers`.

---

### Task 3: Local state, create folder, publish

**Files:**

- Create: `src/core/folder/state.ts`, `src/core/folder/create.ts`, `src/core/folder/publish.ts`, `src/core/folder/types.ts`
- Test: `tests/core/folder/publish.test.ts`

**Interfaces:**

- Consumes: Tasks 1–2.
- Produces:
  - `types.ts`:
    ```ts
    type FolderDeps = {
      userData: string;
      migrationsFolder: string;
      machine: Machine;
      appVersion: string;
      now: () => Date;
    };
    type LocalState = {
      folderPath: string;
      baseRevision: number;
      baseSha256: string;
    };
    type OpenFolder = {
      path: string;
      name: string;
      folderId: string;
      cacheDir: string;
      db: Db;
      conflictCopies: string[];
    };
    type PublishResult =
      | { kind: 'unchanged' }
      | { kind: 'published'; revision: number; at: string }
      | { kind: 'conflict'; folderManifest: Manifest | null }
      | { kind: 'error'; error: unknown };
    ```
  - `state.ts`: `cacheDirFor(userData, folderId): string` (`<userData>/folders/<folderId>`), `readState(cacheDir): Promise<LocalState | null>`, `writeState(cacheDir, s): Promise<void>` (atomic).
  - `create.ts`: `createFolder(path: string, deps: FolderDeps, seedFrom?: string): Promise<{ kind: 'ok'; folder: OpenFolder } | { kind: 'notEmpty' }>`:
    1. Refuse unless `isEmptyDir(path)`. Nothing gets written in that case.
    2. `folderId = randomUUID()`, `mkdir` the cache dir.
    3. If `seedFrom` is given, `new Database(seedFrom).backup(work.db)`. Then `openDb(work.db, migrationsFolder)`.
    4. Write the state `{ folderPath: path, baseRevision: 0, baseSha256: '' }` and call `publish`. If the publish isn't `published`, close the db, remove the cache dir and rethrow.
  - `publish.ts`: `publish(folder: OpenFolder, deps: FolderDeps): Promise<PublishResult>`, following the spec's 5 steps. Snapshot into `<cacheDir>/snapshot.db`. If the hash equals `baseSha256`, return `unchanged`. Re-read the manifest: `missing` is only OK when `baseRevision === 0`; otherwise, if `revision !== baseRevision` or `sha256 !== baseSha256` → `conflict`. Then `copyFileAtomic(snapshot, <folder>/mutumcash.db)`, `writeManifest({ revision: base + 1, schemaVersion: latestMigration(...), publishedBy: deps.machine, publishedAt: now, ... })`, then `writeState`. Any thrown fs error → `{ kind: 'error', error }`, and the state stays untouched.
  - `backupConflictLoser(folderPath: string, sourceDb: string, machineName: string, now: Date): Promise<string>`: copies into `backups/mutumcash-conflito-<machineName>-<yyyy-MM-dd-HHmm>.db` (date-fns `format`), creates `backups/` if needed, and returns the path.

- [ ] **Step 1: Write the failing tests** (tmp `userData` and tmp folder):
  - `createFolder on empty dir publishes revision 1`: the manifest has `revision: 1`, `folderId` = the session's id, `sha256` = `sha256File(mutumcash.db)`, and `mutumcash.db` opens with an empty `settings` table.
  - `createFolder refuses a non-empty folder and writes nothing`: the dir holds `notes.txt` → `{ kind: 'notEmpty' }`, the directory listing is unchanged, and `userData/folders` doesn't exist.
  - `publish without changes is unchanged`
  - `publish after a write bumps revision`: insert an account → `published`, revision 2; open the folder's `mutumcash.db` and find the account; `state.baseRevision === 2`.
  - `publish detects folder moved underneath`: bump `revision` in `mutumcash.json` by hand, write locally, publish → `conflict`; `mutumcash.db` bytes unchanged.
  - `publish detects same revision different hash`: change only `sha256` in the manifest → `conflict`.
  - `publish error leaves state untouched`: `chmod 0o500` the folder (skip on win32) → `error`, `readState` unchanged.
  - `backupConflictLoser names file with machine and minute`
- [ ] **Step 2:** Run `npm test -- tests/core/folder/publish.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `state.ts`, `create.ts`, `publish.ts`, `types.ts`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): create data folder and guarded publish`.

---

### Task 4: Open folder and reconcile

**Files:**

- Create: `src/core/folder/open.ts`
- Test: `tests/core/folder/open.test.ts`

**Interfaces:**

- Consumes: Tasks 1–3.
- Produces:

  ```ts
  type Question =
    | { kind: 'foreignLock'; machineName: string; openedAt: string }
    | { kind: 'stillSyncing' }
    | { kind: 'conflict'; folderBy: string; folderAt: string }; // from the folder manifest
  type Answers = { foreignLock: 'open' | 'cancel'; stillSyncing: 'retry' | 'cancel'; conflict: 'useFolder' | 'keepMine' | 'cancel' };
  type Ask = <K extends Question['kind']>(q: Extract<Question, { kind: K }>) => Promise<Answers[K]>;
  type OpenResult =
    | { kind: 'ok'; folder: OpenFolder; publishNow: boolean }
    | { kind: 'unavailable' | 'notDataFolder' | 'newerFormat' | 'newerSchema' | 'cancelled' };
  openFolder(path: string, deps: FolderDeps, ask: Ask): Promise<OpenResult>;
  findConflictCopies(folder: string): Promise<string[]>; // names matching /^mutumcash.+\.db$/i, excluding DB_FILE and *.tmp
  ```

  Steps, in the order the spec gives:
  1. `!exists(path)` → `unavailable`. Then `readManifest`: `missing`/`invalid` → `notDataFolder`; `newerFormat` → `newerFormat`. If `manifest.schemaVersion > latestMigration(...)` → `newerSchema`.
  2. Lock: another machine's lock that is fresh → `ask(foreignLock)`; `cancel` → `cancelled`. A stale lock doesn't ask.
  3. If `sha256File(mutumcash.db) !== manifest.sha256` → `ask(stillSyncing)`: `retry` loops back to step 1, `cancel` → `cancelled`.
  4. Copy detection: `state = readState(cacheDirFor(folderId))`. If `state.folderPath !== path` (compare `realpath`s) and the old path still has a manifest with the same `folderId` → this is a copy: rewrite this folder's manifest with a new `randomUUID()` folderId (keeping the revision and hash), and continue with `state = null`. If the old path is gone → it was a move; keep the state and update `folderPath`.
  5. Reconcile (local changed = `snapshotDb(open work.db) !== baseSha256`):

     | Case                                                       | Action                                                        | `publishNow` |
     | ---------------------------------------------------------- | ------------------------------------------------------------- | ------------ |
     | no state / no `work.db`                                    | `copyFileAtomic(folder db → work.db)`; base = manifest        | false        |
     | base rev == rev, base sha == sha, local unchanged          | keep                                                          | false        |
     | same as above, local changed                               | keep                                                          | **true**     |
     | rev > base rev, local unchanged                            | replace `work.db` (+ remove `-wal`/`-shm`) with the folder db | false        |
     | rev > base rev, local changed                              | `ask(conflict)`                                               | —            |
     | rev < base rev, **or** rev == base rev with sha ≠ base sha | `ask(conflict)` even if local is unchanged                    | —            |

     On a conflict: `useFolder` → `backupConflictLoser(work.db)`, then replace `work.db` with the folder db and set base = manifest. `keepMine` → `backupConflictLoser(folder db)`, set base = manifest (so the next publish passes the guard), `publishNow: true`. `cancel` → close the db → `cancelled`.

  6. `openDb(work.db, migrationsFolder)`; `writeState`; `writeLock({ openedAt: now, heartbeatAt: now })`; `conflictCopies = findConflictCopies(path)`.
     Always close any temporary db handle that was opened for the snapshot before replacing files.

- [ ] **Step 1: Write the failing tests.** Use a helper `makeFolder()` that `createFolder`s into tmp and then closes the db, plus a second `FolderDeps` with another `machine` and `userData` to simulate the other computer:
  - `rejects a folder without manifest` (non-empty dir with random files) → `notDataFolder`, nothing written
  - `missing path is unavailable`
  - `newer format and newer schema are refused`
  - `fresh foreign lock asks; cancel aborts`, `fresh foreign lock asks; open proceeds`, `stale lock does not ask`
  - `hash mismatch asks stillSyncing; retry after fix opens`
  - one test per reconcile row (6), each asserting the resulting accounts in the opened db, `publishNow`, and the files in `backups/` for the conflict rows (both `useFolder` and `keepMine`)
  - `copied folder gets a new folderId`: `cp -R` the folder, open the original then the copy → different `folderId`s, different `cacheDir`s
  - `moved folder keeps its cache`: rename the folder, open → same `cacheDir`, local unpublished change kept
  - `reports sync-client conflict copies`: create `mutumcash-MacBook.db` and `mutumcash (1).db` → both listed
  - `takes the lock`: the lock file has our `machineId`
- [ ] **Step 2:** Run `npm test -- tests/core/folder/open.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `open.ts`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): open data folder with lock, sync check and reconcile`.

---

### Task 5: Legacy import

**Files:**

- Create: `src/core/folder/import-legacy.ts` (`src/core/db/legacy.ts` already exists and does something else)
- Test: `tests/core/folder/import-legacy.test.ts`

**Interfaces:**

- Consumes: `createFolder(path, deps, seedFrom)` (Task 3).
- Produces: `legacyDbPath(userData): string`; `hasLegacyDb(userData): Promise<boolean>` (true only when `mutumcash.db` exists); `importLegacy(target: string, deps: FolderDeps): Promise<{ kind: 'ok'; folder: OpenFolder } | { kind: 'notEmpty' }>`. It opens the legacy db, runs `PRAGMA wal_checkpoint(TRUNCATE)` and closes it, calls `createFolder(target, deps, legacyPath)`, and on `ok` renames `mutumcash.db` → `mutumcash.db.migrated` (removing any leftover `-wal`/`-shm`).

- [ ] **Step 1: Write the failing tests:** `imports legacy rows and renames the file` (a legacy db created with `createTestDb`-style content written to disk, with one account → the folder db has the account, `mutumcash.db.migrated` exists, `hasLegacyDb` → false); `non-empty target leaves legacy untouched`.
- [ ] **Step 2:** Run `npm test -- tests/core/folder/import-legacy.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): import legacy userData database into a data folder`.

---

### Task 6: FolderSession (debounced publish, heartbeat, status, close)

**Files:**

- Create: `src/core/folder/session.ts`, `src/shared/folder.ts` (holds `SyncStatus` here and `FolderState` from Task 8, so the preload and renderer can import them; core/main import from `@shared/folder`)
- Test: `tests/core/folder/session.test.ts`

**Interfaces:**

- Consumes: `OpenFolder`, `publish`, `backupConflictLoser`, `writeLock`/`removeLock`, `watchExternalChanges` (`src/core/watch.ts`).
- Produces:

  ```ts
  // in src/shared/folder.ts
  type SyncStatus =
    | { state: 'saved'; at: string }
    | { state: 'saving' }
    | { state: 'error'; reason: string; lastSavedAt: string | null }
    | { state: 'conflict' };
  class FolderSession {
    constructor(
      folder: OpenFolder,
      deps: FolderDeps,
      opts?: {
        onStatus?: (s: SyncStatus) => void;
        onExternalChange?: () => void;
      },
    );
    readonly folder: OpenFolder;
    get db(): Db;
    get status(): SyncStatus;
    markChanged(): void; // arms the PUBLISH_DEBOUNCE_MS debounce
    publishNow(): Promise<PublishResult>; // serialized: concurrent calls share one in-flight publish
    resolveConflict(choice: 'useFolder' | 'keepMine'): Promise<void>; // runtime conflict
    close(opts?: { timeoutMs?: number }): Promise<{ published: boolean }>;
  }
  ```

  Behavior:
  - The constructor starts the heartbeat (rewrites the lock every `HEARTBEAT_MS`) and `watchExternalChanges(db, () => { markChanged(); onExternalChange?.() })`. Initial status: `saved` with the manifest's `publishedAt`.
  - Publish results map to statuses: `published` → `saved`; `unchanged` → stays `saved`; `error` → `error` and schedules a retry (5 s, doubling, capped at 5 min, reset after a success); `conflict` → `conflict`, which stops automatic publishing until `resolveConflict` runs.
  - `resolveConflict('useFolder')`: back up `work.db` as the loser, close the db, replace `work.db` with the folder db, reopen with `openDb`, set the state base to the folder manifest, status `saved`, and call `onExternalChange` so the UI refetches. `'keepMine'`: back up the folder db as the loser, set the base to the folder manifest, then `publishNow()`.
  - `close`: stop the timers, `await Promise.race([publishNow(), timeout])`, `removeLock`, close the db. `published` is true only when the publish ended `published` or `unchanged`.
  - Use injected `setTimeout`/`clearTimeout` via vitest fake timers. No real waits in tests.

- [ ] **Step 1: Write the failing tests** (with `vi.useFakeTimers()`):
  - `debounces publishes`: 3 `markChanged` calls within 5 s plus a write → one new revision after advancing 5 s
  - `publishNow is serialized`: two concurrent calls → one revision bump
  - `heartbeat refreshes lock`: advance 60 s → a newer `heartbeatAt`
  - `publish failure keeps local data and retries with backoff`: make the folder read-only, write, advance → status `error`; retries happen at +5 s and +10 s (spy on `publish`); restore permissions → `saved`, the folder has the data
  - `runtime conflict stops auto publish`: bump the folder manifest by hand, write, advance → `conflict`; further `markChanged` calls don't publish; `resolveConflict('keepMine')` → published, and a loser file exists in `backups/`
  - `resolveConflict useFolder reloads folder data`
  - `close publishes and releases the lock`
  - `close() resolves after timeout even if publish hangs`: stub `publish` to never resolve → `close({ timeoutMs: 10_000 })` resolves after advancing 10 s with `published: false`, and the db is closed
- [ ] **Step 2:** Run `npm test -- tests/core/folder/session.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement `session.ts`. Inject `publish` through an optional `opts.publishFn` so the hang test can stub it.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(core): folder session with debounced publish, heartbeat and conflict handling`.

---

### Task 7: Locale keys, main i18n and menu template

**Files:**

- Modify: `src/shared/locales/en.json`, `pt-BR.json`, `es.json`
- Modify: `src/shared/errors.ts` (add `'NO_FOLDER'` to `ErrorCode`)
- Create: `src/main/i18n.ts`, `src/main/menu.ts`
- Test: `tests/main/menu.test.ts`, and the existing locale-parity test (if `feat/i18n` has one) must keep passing

**Interfaces:**

- Produces:
  - Locale keys (English values shown; write pt-BR and es too):
    - `errors.noFolder`: "No data folder is open"
    - `menu.file` "File", `menu.newFolder` "New Data Folder…", `menu.openFolder` "Open Data Folder…", `menu.openRecent` "Open Recent", `menu.clearRecents` "Clear Recent", `menu.revealMac` "Show Folder in Finder", `menu.revealOther` "Show Folder in Explorer", `menu.saveNow` "Save to Folder Now", `menu.closeFolder` "Close Folder", `menu.quit` "Quit", `menu.edit` "Edit", `menu.view` "View", `menu.window` "Window"
    - `folder.start.title` "Where should your data live?", `folder.start.create` "Create new data folder…", `folder.start.open` "Open existing folder…", `folder.start.migrate` "Move my current data to a folder…", `folder.start.recent` "Recent", `folder.start.unavailable` "(unavailable)", `folder.start.remove` "Remove from list"
    - `folder.errors.notEmpty` "This folder isn't empty and isn't a MutumCash folder. Choose an empty folder.", `folder.errors.notDataFolder` "This isn't a MutumCash data folder.", `folder.errors.newerFormat` / `folder.errors.newerSchema` "This folder was created by a newer version of MutumCash.", `folder.errors.unavailable` "This folder can't be reached."
    - `folder.dialogs.foreignLock` "This folder is open on {{machine}} since {{time}}.", `folder.dialogs.openAnyway` "Open anyway", `folder.dialogs.stillSyncing` "The folder is still syncing.", `folder.dialogs.conflict` "This folder was changed on {{machine}} ({{time}}) and this computer has changes that weren't saved to the folder.", `folder.dialogs.useFolder` "Use the folder's version", `folder.dialogs.keepMine` "Keep mine", `folder.dialogs.loserNote` "The other version will be kept in the backups folder.", `folder.dialogs.closeUnpublished` "Couldn't save to the folder. Close anyway? Your changes stay on this computer and will be saved next time.", `folder.dialogs.closeAnyway` "Close anyway"
    - `folder.status.saved` "saved {{ago}}", `folder.status.saving` "saving…", `folder.status.error` "couldn't save to the folder", `folder.status.conflict` "conflict", `folder.status.conflictCopies` "Found conflict copies created by your sync app", `folder.status.reveal` "Show in folder"
  - `src/main/i18n.ts`: `createMainI18n(preferred: readonly string[]): { t: TFunction; setLanguage(l: Language): void; language(): Language }`, starting from `matchLanguage(preferred)` (`@shared/i18n`).
  - `src/main/menu.ts`: `buildMenuTemplate(input: { platform: NodeJS.Platform; t: TFunction; hasFolder: boolean; recents: { path: string; name: string; available: boolean }[]; actions: MenuActions }): MenuItemConstructorOptions[]` (type-only import from `electron`, which keeps it testable). `MenuActions = { newFolder; openFolder; openRecent(path); clearRecents; reveal; saveNow; closeFolder }`, each `() => void` except `openRecent`. Accelerators: `CmdOrCtrl+Shift+N`, `CmdOrCtrl+O`, `CmdOrCtrl+S`. On darwin the template adds `{ role: 'appMenu' }` first plus `editMenu`, `viewMenu` and `windowMenu` roles; elsewhere the File menu ends with a separator and `{ role: 'quit', label: t('menu.quit') }`, plus edit/view roles.

- [ ] **Step 1: Write the failing tests** in `tests/main/menu.test.ts`:
  - `file menu items disabled without folder`: `hasFolder: false` → reveal/saveNow/closeFolder have `enabled: false`; new/open are enabled
  - `recent submenu lists entries then clear`: unavailable entries have `enabled: false`; the last item is `menu.clearRecents`; clicking an entry calls `openRecent(path)`
  - `darwin has app menu and Finder label; win32 has quit and Explorer label`
  - `main i18n follows OS then switches`: `createMainI18n(['pt-PT'])` → `t('menu.file')` is the pt-BR value; `setLanguage('es')` → the es value
- [ ] **Step 2:** Run `npm test -- tests/main/menu.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Add the locale keys and the error code, and implement `i18n.ts` and `menu.ts`.
- [ ] **Step 4:** Run `npm test`. Expected: PASS, including any locale-parity/error-key tests from `feat/i18n`.
- [ ] **Step 5:** Commit: `feat(main): folder locale keys, main i18n and File menu template`.

---

### Task 8: Main folder controller and IPC

**Files:**

- Create: `src/main/folder-controller.ts`
- Modify: `src/main/ipc.ts`
- Test: `tests/main/folder-controller.test.ts`, update `tests/main/ipc.test.ts`

**Interfaces:**

- Consumes: everything in `src/core/folder/`, plus `Ask` (Task 4).
- Produces:
  - `src/main/ipc.ts`: `registerIpc(ipcMain, getSession: () => FolderSession | null)`. With no session, each `api:*` returns `{ ok: false, error: { code: 'NO_FOLDER', key: 'errors.noFolder', params: {}, message } }`. Otherwise it returns `invoke(session.db, name, input)`; if the result is `ok`, it calls `session.markChanged()` (cheap: publish is a no-op when the hash didn't change).
  - `src/main/folder-controller.ts`:
    ```ts
    // FolderState goes in src/shared/folder.ts
    type FolderState =
      | { kind: 'none'; recents: (RecentEntry & { available: boolean })[]; hasLegacy: boolean }
      | { kind: 'open'; name: string; path: string; status: SyncStatus; conflictCopies: string[] };
    type ControllerDeps = FolderDeps & {
      ask: Ask;
      askCloseUnpublished: () => Promise<'close' | 'cancel'>;
      pickFolder: (purpose: 'create' | 'open') => Promise<string | null>;
      showError: (key: string) => void;
      onState: (s: FolderState) => void;  // pushes folder:changed + rebuilds the menu
      onDataChanged: () => void;
      reveal: (path: string) => void;
    };
    class FolderController {
      constructor(deps: ControllerDeps);
      get session(): FolderSession | null;
      state(): Promise<FolderState>;
      startup(): Promise<void>;                  // reopen most recent if available, else stay 'none'
      create(): Promise<void>; open(): Promise<void>; openRecent(path: string): Promise<void>;
      migrateLegacy(): Promise<void>; removeRecent(path: string): Promise<void>; clearRecents(): Promise<void>;
      close(): Promise<boolean>;                 // false if the user cancelled
      publishNow(): Promise<void>; resolveConflict(choice: 'useFolder' | 'keepMine'): Promise<void>;
      reveal(): void;
      quit(): Promise<void>;                     // close with QUIT_TIMEOUT_MS, never asks
    }
    registerFolderIpc(ipcMain: Pick<IpcMain, 'handle'>, c: FolderController): void;
    // channels: folder:state, folder:create, folder:open, folder:openRecent, folder:removeRecent,
    //           folder:migrateLegacy, folder:close, folder:publishNow, folder:resolveConflict, folder:reveal
    ```
  - Behavior: `create`/`open`/`openRecent`/`migrateLegacy` first `close()` the current session (stopping if that returns false), then run the core function, map non-ok results to `showError('folder.errors.<kind>')` (except `cancelled`), `touchRecent`, start a `FolderSession` whose `onStatus` → `onState`, and finally `onState`. `close()`: if the session status is `error` or `conflict`, first `askCloseUnpublished()`, and on `cancel` return false with the session untouched. Then `session.close()`; if that returns `published: false` (the timeout hit), close anyway, since the local copy keeps the data. Recents availability = `exists(path/mutumcash.json)`.

- [ ] **Step 1: Write the failing tests** (fake deps, tmp dirs):
  - `api returns NO_FOLDER without a session` (in `ipc.test.ts`)
  - `successful op marks the session changed` (in `ipc.test.ts`)
  - `startup reopens most recent available folder`, `startup stays none when most recent is unavailable` (state lists it with `available: false`)
  - `opening the already-open folder is a no-op` (one `FolderSession`, the lock untouched)
  - `open shows error for non-data folder and stays none`
  - `switching folders closes the first one` (the first folder's lock is removed and its pending change published)
  - `close asks when status is error; cancel keeps the session`
  - `state reports hasLegacy`
- [ ] **Step 2:** Run `npm test -- tests/main`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(main): folder controller and folder IPC`.

---

### Task 9: Wire the Electron bootstrap and preload

**Files:**

- Modify: `src/main/index.ts`, `src/main/paths.ts` (remove `dbPath`, add `userDataPath()`), `src/preload/index.ts`, `src/preload/index.d.ts`

**Interfaces:**

- Consumes: `FolderController`, `registerIpc`, `registerFolderIpc`, `buildMenuTemplate`, `createMainI18n`.
- Produces: `window.api.folder = { state(): Promise<FolderState>; create(); open(); openRecent(path); removeRecent(path); migrateLegacy(); close(); publishNow(); resolveConflict(choice); reveal(); onChanged(cb: (s: FolderState) => () => void) }`, with push channel `folder:changed`. Types come from `@shared/folder`.

- [ ] **Step 1:** In `index.ts`: on `whenReady`, `loadMachine(userData, os.hostname())`; `createMainI18n(app.getPreferredSystemLanguages())`; build `ask` with `dialog.showMessageBox` (buttons and texts from the Task 7 keys; `foreignLock` time formatted with `toLocaleString(i18n.language())`); `pickFolder` with `dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] })`; `reveal` → `shell.openPath`. `onState`: send `folder:changed` to the window and rebuild the menu via `Menu.setApplicationMenu(Menu.buildFromTemplate(buildMenuTemplate(...)))`. When a folder opens, call `invoke(session.db, 'settings.get', {})` and `i18n.setLanguage(settings.language)` if non-null, then rebuild the menu. Then `registerIpc(ipcMain, () => controller.session)`, `registerFolderIpc`, `await controller.startup()`, `createWindow()`. `autoHideMenuBar: process.platform === 'darwin'` (so it's visible on Windows/Linux). The `before-quit` handler: `e.preventDefault()` once, `await controller.quit()`, then `app.quit()`. Remove the old `openDb` / `watchExternalChanges` code from `index.ts` (the session owns them now).
- [ ] **Step 2:** Preload: expose `folder` as above.
- [ ] **Step 3:** Run `npm run typecheck && npm test`. Expected: PASS.
- [ ] **Step 4:** Manual check with `npm run dev` (unset `ELECTRON_RUN_AS_NODE`): with no folder, the File menu shows new/open enabled and the other items disabled; ⌘O opens the picker. (The renderer screens come in Task 10; the window may show the existing app erroring with NO_FOLDER, which is expected at this point.)
- [ ] **Step 5:** Commit: `feat(main): bootstrap through folder controller, menu and preload folder api`.

---

### Task 10: Renderer start screen and folder gate

**Files:**

- Create: `src/renderer/src/lib/folder.ts`, `src/renderer/src/components/FolderGate.tsx`, `src/renderer/src/routes/start.tsx`
- Modify: `src/renderer/src/App.tsx` (wrap `StartupGate` in `FolderGate`), `vitest.config.mts` (coverage include)
- Test: `tests/renderer/FolderGate.test.tsx`

**Interfaces:**

- Consumes: `window.api.folder` (Task 9), `FolderState` (`@shared/folder`), `setLanguage` / `matchLanguage`.
- Produces: `useFolderState(): FolderState | undefined` (initial `folder.state()` plus a subscription to `onChanged`); `<FolderGate>{children}</FolderGate>`: while `undefined` → the existing Splash; `kind: 'none'` → `<StartScreen state={...} />` after `setLanguage(matchLanguage(navigator.languages))`; `kind: 'open'` → children, **keyed by folder path** so that switching folders remounts everything and the TanStack Query cache gets cleared (`queryClient.clear()` on path change).
- `StartScreen` follows the spec's sketch: title, the Create and Open buttons, a Migrate button only when `hasLegacy`, and a Recents list (name, path, relative `lastOpenedAt` via date-fns with the active locale; unavailable entries greyed out with `folder.start.unavailable` and not clickable; a remove control with an `aria-label` from `folder.start.remove`).

- [ ] **Step 1: Write the failing tests** (mock `window.api.folder`):
  - `shows start screen when no folder`: the Create/Open buttons call `create`/`open`
  - `migrate button only with legacy data`
  - `recent entries: available opens, unavailable is disabled, remove calls removeRecent`
  - `renders children when a folder is open and remounts on folder change`: emit `onChanged` with another path → a child effect runs twice
- [ ] **Step 2:** Run `npm test -- tests/renderer/FolderGate.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(renderer): start screen and folder gate`.

---

### Task 11: Sync status indicator

**Files:**

- Create: `src/renderer/src/components/FolderStatus.tsx`
- Modify: `src/renderer/src/components/AppSidebar.tsx` (add a `SidebarFooter` with `FolderStatus`, next to `ThemeToggle` if the theme work has landed), `vitest.config.mts`
- Test: `tests/renderer/FolderStatus.test.tsx`

**Interfaces:**

- Consumes: `useFolderState()` (Task 10), `window.api.folder.reveal / resolveConflict / publishNow`.
- Produces: `FolderStatus` shows `<name> · <status>`, using `folder.status.*` keys; `saved` renders `formatDistanceToNowStrict` (refreshed every 10 s). `error` has a tooltip with the reason and the last save time. `conflict` is a button that opens a shadcn `AlertDialog` with `folder.dialogs.conflict` and the `useFolder`/`keepMine` actions → `resolveConflict`. When `conflictCopies.length > 0`, show a warning icon with the `folder.status.conflictCopies` tooltip and a `folder.status.reveal` action. Clicking the name → `reveal()`.

- [ ] **Step 1: Write the failing tests:** one per status (`saved`, `saving`, `error` with tooltip text, `conflict` dialog → `resolveConflict('keepMine')`), `conflict copies warning reveals folder`, `clicking name reveals`.
- [ ] **Step 2:** Run `npm test -- tests/renderer/FolderStatus.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(renderer): folder sync status in sidebar`.

---

### Task 12: Docs and end-to-end verification

**Files:**

- Modify: `README.md` (Features: data folder, File menu; replace "Your data lives in a SQLite file on your computer" with the folder model), `ARCHITECTURE.md` (the database location line `app.getPath('userData')/mutumcash.db` → data folder + local working copy; a short section on publish/reconcile pointing to the spec)

- [ ] **Step 1:** Update the docs.
- [ ] **Step 2:** Run `npm run verify`. Expected: typecheck, lint and format pass; coverage ≥ 80% on all four metrics.
- [ ] **Step 3:** Manual check in `npm run dev` (unset `ELECTRON_RUN_AS_NODE`), each item observed:
  1. Fresh `userData` with a legacy `mutumcash.db` → the start screen shows "Move my current data…"; moving it into an empty folder shows the old accounts; `mutumcash.db.migrated` exists.
  2. Create an account → within ~5 s the status reads "saved"; `mutumcash.json` revision increments.
  3. Quit and relaunch → the folder reopens automatically.
  4. Rename the folder in Finder while the app is closed → relaunch shows the start screen with it unavailable; Open it at the new path → data intact, same cache.
  5. Simulate the other computer: copy the folder's `mutumcash.lock.json` with another `machineId` and the current `heartbeatAt`, close and reopen the folder → the "open on …" dialog.
  6. Hand-bump `revision` in `mutumcash.json` while open, then edit something → status "conflict"; "Keep mine" → a loser file appears in `backups/`.
  7. Make the folder read-only while open, edit → status "couldn't save"; restore permissions → it recovers.
- [ ] **Step 4:** Commit: `docs: data folder in README and ARCHITECTURE`.
