# Design: User-chosen data folder (cloud-drive friendly)

Date: 2026-12-08 · Size: project · Builds on: [foundation design](archived/2026-12-08-fundacao-contas-lancamentos-design.md), [i18n design](archived/2026-12-08-i18n-design.md)

## Intent

Today the database lives at a fixed path (`app.getPath('userData')/mutumcash.db`, see `src/main/paths.ts`). The user wants **flexibility**: to point the app at **any folder on their computer** to store the data. A cloud drive folder such as OneDrive is just one case of "any folder", treated exactly like any other folder. It is the case that shapes the safety design, because it lets the data be opened from another computer.

The app therefore works on a **data folder** the user picks. On first run it asks for one. A native **File** menu lets the user create a folder, open another one, reopen recent ones, and so on.

Usage model (decided): **several computers, one at a time.** The same folder may be opened on the home Mac today and on a laptop tomorrow, but never on both at the same moment.

## Goals

1. On first run, and whenever no folder can be opened, show a **start screen**: create a new data folder, open an existing one, recent folders, and (if legacy data exists) move the current data into a folder.
2. A native **File** menu (`Arquivo`): new data folder, open data folder, open recent ▸, reveal folder in Finder/Explorer, save to folder now, close folder.
3. The folder in the cloud drive always contains a **complete, consistent** database. The sync client never sees a half-written file.
4. Opening the folder on another computer gets the **latest published data**, and the app **never silently overwrites** newer data written elsewhere.
5. If another computer has the folder open, the app **warns** before opening it.
6. The app stays as fast as today: the UI never waits on the cloud folder.
7. Existing users keep their data (one-step move from `userData` into a folder).
8. A folder is a folder: the app has no notion of "cloud" or "offline". If the chosen folder can't be reached, it is unavailable, full stop (see Startup). _(decided by the user)_
9. Settings (language/currency from i18n) live in the database, so they travel with the folder. A new folder goes through onboarding.

## Non-goals

- Using the same folder on two computers **at the same time**, or merging edits made on two computers. A SQLite file in a synced folder can't do this. It would need a server or a different storage format.
- Talking to OneDrive/Dropbox/iCloud APIs. The app only reads and writes a normal folder. Whatever syncs it is the user's business.
- Encrypting the folder.
- Several windows / several folders open at once.
- Exposing folder switching to the AI (MCP/CLI). Folder choice is a GUI concern; stage 3 only needs to know _which_ folder to use (see below).

## Anti-goals (failure even if it "works")

- Losing data silently: any situation where edits vanish without the user being asked or a backup copy being kept.
- The app feeling slow, or freezing while the cloud drive is slow or offline.
- Requiring a specific cloud provider.

## Constraints

- `src/core/` must not import `electron` (enforced by `tests/core/no-electron.test.ts`). Folder/sync logic that MCP/CLI will reuse goes in core, using plain Node `fs`. Dialogs and menus stay in `src/main/`.
- SQLite in WAL mode uses three files (`.db`, `-wal`, `-shm`) and expects local, non-synced storage. It must **not** run in WAL mode directly inside a synced folder.
- The renderer is sandboxed, with `contextIsolation`. New capabilities go through the preload, like the theme toggle does.
- Coverage 80%, lint warnings fail (project quality bar).
- In-flight work this must fit with: `feat/i18n` (settings table + onboarding gate in the renderer), stage 2 backup (`db.backup()` → `.zip`), stage 3 MCP/CLI (`MutumCash --mcp`, `--cli`).

## Approaches

- **A. Open the database directly in the cloud folder** (single-file journal mode, plus a lock file). Simplest. But the sync client watches a file that changes constantly and may upload a mid-write state. Worse: opening on a second computer before the sync client finished downloading means working on stale data and producing a sync conflict copy. The lock file itself depends on sync, so it only partly helps.
- **B. Local working copy + publish snapshots to the folder. Chosen.** The app works on a local copy (WAL, fast, as today). A few seconds after changes, on ⌘S and on close, it publishes a consistent snapshot into the folder using `db.backup()`: write to a temp file, then rename. A small manifest with a revision number lets the app tell, on open, whether the folder is newer, older or diverged, and ask instead of overwriting. It reuses the consistent-copy mechanism of stage 2. MCP on the same machine uses the same local copy instead of fighting over the cloud file. Cost: more moving parts, and after a crash the latest edits stay in the local copy until the next launch publishes them.
- C. A single document file (`.mutum`) instead of a folder. Rejected: the user asked for a folder, and a folder can hold backup/conflict copies next to the data.

## Design

### Folder layout

```
<data folder>/                  e.g. ~/OneDrive/Finanças
  mutumcash.db                  last published snapshot (journal_mode DELETE, never WAL)
  mutumcash.json                manifest (written after each publish)
  mutumcash.lock.json           who has the folder open (heartbeat)
  backups/                      conflict and safety copies, created on demand
```

**Manifest** (`mutumcash.json`):

```json
{
  "format": 1,
  "folderId": "uuid, generated when the folder is created",
  "revision": 42,
  "schemaVersion": "last applied drizzle migration tag",
  "appVersion": "0.2.0",
  "publishedAt": "ISO-8601",
  "publishedBy": { "machineId": "uuid", "machineName": "MacBook-de-Tiago" },
  "sha256": "hash of mutumcash.db"
}
```

**Lock** (`mutumcash.lock.json`): `{ machineId, machineName, openedAt, heartbeatAt }`. It is a separate file from the manifest so the heartbeat doesn't rewrite the manifest. _(my call; the playback described this as part of the manifest)_

A folder **is a data folder** if it contains `mutumcash.json` with a known `format`. An **empty** folder can become a new data folder. Anything else is refused with a message ("Esta pasta não está vazia e não é uma pasta do MutumCash").

### Local state (per machine, in `userData`)

```
userData/
  machine.json                  { machineId } — random uuid created once
  recent.json                   [{ path, name, folderId, lastOpenedAt }], max 10
  folders/<folderId>/
    work.db (+ -wal, -shm)      local working copy, WAL as today
    state.json                  { folderPath, baseRevision, baseSha256 }
  mutumcash.db                  legacy file, only until migrated
```

The cache is keyed by `folderId`, not by path, so moving or renaming the folder inside OneDrive does not lose the local copy. `machineName` comes from `os.hostname()`.

### Opening a folder

Core function, e.g. `openFolder(path, { machine, cacheRoot, migrationsFolder, ask })`, where `ask` is a callback main implements with native dialogs. Steps:

1. **Read the manifest.** Missing/invalid → not a data folder. `format` newer than the app knows → refuse ("criada por uma versão mais nova do MutumCash").
2. **Check the lock.** If it belongs to another machine and `heartbeatAt` is recent (fresh = under ~15 min; heartbeat every ~60 s; builder tunes), ask: _"Esta pasta está aberta no Notebook desde 09:12. Abrir mesmo assim?"_ [Abrir mesmo assim] [Cancelar]. A stale lock is ignored, and the prompt says so ("aberta no Notebook, sem sinal há 3 dias").
3. **Check the snapshot.** Compute the sha256 of `mutumcash.db`. If it does not match the manifest, the sync client is probably still downloading: _"A pasta ainda está sincronizando"_ with [Tentar de novo] [Cancelar]. Don't open a mismatched file.
4. **Reconcile with the local copy** (`state.json`):

   | Situation                                                             | Action                                               |
   | --------------------------------------------------------------------- | ---------------------------------------------------- |
   | No local copy                                                         | Copy folder db → `work.db`; base = manifest revision |
   | `baseRevision == revision`, local unchanged                           | Use local copy                                       |
   | `baseRevision == revision`, local changed (e.g. crash before publish) | Use local copy, publish right away                   |
   | `revision > baseRevision`, local unchanged                            | Replace local copy with folder db                    |
   | `revision > baseRevision`, local changed                              | **Conflict** (below)                                 |

   | Folder diverged: `revision < baseRevision` (rollback via OneDrive history, restored copy) **or** same revision with a different hash (two machines published the same revision while one was offline) | **Conflict** (below), even if local is unchanged _(my call: any divergence asks; never pick a side silently)_ |

   "Local changed" = the sha256 of a fresh `db.backup()` snapshot of `work.db` differs from `baseSha256`. Comparing snapshots, not file bytes, avoids false positives from WAL checkpoints. _(my call)_

5. **Open the local copy** with the existing `openDb` (WAL, migrations). If the database schema is newer than the app's migrations → refuse, same rule as stage 2 restore.
6. **Sync-client conflict copies:** if files like `mutumcash-<something>.db` or `mutumcash (1).db` appear next to `mutumcash.db`, show a non-blocking warning ("Encontrei cópias em conflito criadas pelo OneDrive") with a reveal-in-folder button. The app never reads or deletes them. _(my call)_
7. **Copied folder:** if `state.json.folderPath` differs from the path being opened **and** the old path still holds a manifest with the same `folderId`, the folder is a copy, not a move. Give it a new `folderId` (rewrite its manifest, revision kept) and a fresh local copy, so two folders never share one `work.db`. If the old path is gone, it was a move: update `folderPath`. _(my call)_
8. **Take the lock**, start the heartbeat, add the folder to the top of `recent.json`, and start watching for changes.

**Conflict:** _"Esta pasta foi alterada no Notebook (hoje 10:40) e este computador tem alterações que não foram salvas na pasta."_ [Usar a versão da pasta] [Manter a minha] [Cancelar]. Whichever side loses is saved as `backups/mutumcash-conflito-<machineName>-<AAAA-MM-DD-HHmm>.db` before anything is replaced. Nothing is ever discarded without a copy.

### Publishing

Triggers: ~5 s after the last change (debounced), **Salvar na pasta agora** (⌘S/Ctrl+S), closing the folder, quitting the app.

Change detection: after every successful operation through `invoke` from IPC, plus the existing `watchExternalChanges` event (MCP on the same machine). Both just mark the folder "maybe changed" and arm the debounce. The publish step itself decides whether anything really changed by comparing hashes. _(my call)_

Steps (core, e.g. `publish(folder)`):

1. Snapshot `work.db` to a temp file in the local cache with `db.backup()`, then set `journal_mode=DELETE` on the snapshot. Hash it. If the hash equals `baseSha256`, stop (nothing to publish).
2. Re-read the folder manifest. If `revision != baseRevision`, someone else published: **stop publishing**, set the status to conflict and show the same conflict dialog (the loser goes to `backups/`).
3. Copy the snapshot to `<folder>/mutumcash.db.tmp`, fsync, rename over `mutumcash.db`.
4. Write the manifest (`revision + 1`, new sha256, publishedBy/At) to `mutumcash.json.tmp`, then rename.
5. Update `state.json` (base = new revision and hash).

The db is renamed before the manifest. A reader that catches the moment in between sees a hash mismatch and treats it as "still syncing" (step 3 of opening), which is safe.

Failures (folder offline, drive unmounted, permission denied): keep working locally, show the error status, retry with backoff. Data is safe in the local copy, and the next successful publish carries everything.

Publishing runs off the UI path. Snapshot and copy are async, and IPC operations never wait for them.

### Closing, switching, quitting

- **Close folder / open another / open recent:** publish (wait for it), release the lock, stop heartbeat and watcher, close the db, then reload the renderer into the new state. If the publish fails, ask: _"Não foi possível salvar na pasta. Fechar mesmo assim? Suas alterações ficam guardadas neste computador e serão salvas na próxima vez."_
- **Quit:** same, via `before-quit` with `preventDefault` until the publish finishes (with a timeout; on timeout quit anyway, since the local copy keeps the data).
- **Startup:** reopen the most recent folder if it is available. Otherwise show the start screen, with that folder greyed out as "(indisponível)". There is **no offline mode**: a local copy whose folder can't be reached is never opened on its own. _(decided by the user)_ While a folder is open, a failed publish keeps the data in the local copy and retries (see Publishing). That is a write failure, not an offline mode.

### Start screen (renderer)

Shown when no folder is open. It replaces the whole layout, before the i18n settings gate.

```
┌──────────────────────────────────────────┐
│  MutumCash                               │
│  Onde seus dados vão ficar?              │
│                                          │
│  [ Criar nova pasta de dados… ]          │
│  [ Abrir pasta existente…     ]          │
│  [ Mover meus dados atuais para uma pasta… ]   ← only if legacy db exists
│                                          │
│  Recentes                                │
│   Finanças   ~/OneDrive/Finanças   há 2 dias   │
│   Mutum      ~/Documentos/Mutum (indisponível) │
└──────────────────────────────────────────┘
```

- **Create:** native folder picker (`createDirectory` allowed). The folder must be empty. Creates a fresh db in the cache via `openDb`, publishes revision 1. The i18n onboarding then runs because the settings are empty.
- **Open:** native folder picker → `openFolder`.
- **Recent:** unavailable entries are shown greyed out with "(indisponível)" and can be removed from the list.
- **Move current data:** pick an empty folder. The legacy `userData/mutumcash.db` becomes the folder's revision 1 (published via the same snapshot path). The legacy file is then renamed to `mutumcash.db.migrated`, not deleted. _(my call: keep it until the user is confident; no auto-cleanup)_

### File menu (main, native)

Set with `Menu.setApplicationMenu`. On macOS the menu bar also has the app menu, Editar, Exibir and Janela with standard roles. On Windows/Linux, `autoHideMenuBar` is turned off so `Arquivo` is visible.

```
Arquivo
  Nova pasta de dados…        ⇧⌘N
  Abrir pasta de dados…       ⌘O
  Abrir recente             ▸ (list, then "Limpar recentes")
  ─────────
  Mostrar pasta no Finder     (Explorer on Windows)
  Salvar na pasta agora       ⌘S
  Fechar pasta
  ─────────
  Sair                        (Windows/Linux only)
```

Items that need an open folder are disabled when none is open. The menu is rebuilt when recents or the open folder change.

### Status indicator (renderer)

In the sidebar footer, next to the theme toggle: the folder name plus the sync state.

- `Finanças · salvo há 10 s`
- `Finanças · salvando…`
- `Finanças · ⚠ não foi possível salvar na pasta` (tooltip with the reason and when it last succeeded)
- `Finanças · ⚠ conflito` (click → conflict dialog)

Clicking the name reveals the folder.

### Process wiring

- `src/main/index.ts` no longer opens a db at startup. A small **folder session** in main holds the current `{ db, folder, stopWatch, heartbeat }`, or nothing.
- `registerIpc` takes a `getDb()` instead of a `Db`. When no folder is open, operations return a typed error (`NO_FOLDER`), and the renderer is on the start screen anyway.
- New IPC outside the operation contract (like theme, since it is GUI-only): `folder:state` (none | open with name, path, sync status, last published), `folder:create`, `folder:open`, `folder:openRecent`, `folder:removeRecent`, `folder:migrateLegacy`, `folder:close`, `folder:publishNow`, `folder:reveal`, and a push event `folder:changed` for state/sync updates. Exposed in the preload as `window.api.folder`.
- Lock and conflict prompts are **native** `dialog.showMessageBox` calls from main, through the `ask` callback, so core stays UI-free.
- `src/main/paths.ts`: `dbPath()` goes away. It gains `userDataPath()`/`cacheRoot()` and keeps `migrationsPath()`.

### Core layout

```
src/core/folder/
  manifest.ts     read/validate/write manifest and lock (atomic temp+rename)
  machine.ts      load/create machine.json
  recent.ts       recent.json list (max 10, dedupe by folderId)
  open.ts         openFolder: lock check, hash check, reconcile, openDb
  publish.ts      snapshot, hash, guarded publish, conflict detection
  legacy.ts       migrate userData/mutumcash.db into a new folder
```

All of it is plain Node, and paths are injected so it can be tested against temp dirs.

### MCP/CLI (stage 3, only what this design fixes)

- `MutumCash --mcp` / `--cli` use the **most recent folder** from `recent.json`. A `--data <folder>` flag overrides it.
- They open the same local copy (`folders/<folderId>/work.db`) as the app, which is safe in WAL across processes, and use the same publish path. Stage 3's design must make sure only one process on a machine publishes at a time (e.g. a local publish lock). Not built now.

### Interaction with in-flight work

- **Build order:** this is built **after `feat/i18n` merges**, on top of its `openDb`, settings and error keys. _(my call)_
- **Language before a folder is open:** the start screen, File menu and pre-open dialogs (lock, still syncing, conflict) follow the **OS locale** (`app.getLocale()` mapped to en / pt-BR / es, fallback en), using the same locale files as the renderer. Main gets a small i18next instance. Once a folder is open, the folder's `settings.language` takes over and main rebuilds the menu. No hard-coded strings: the Portuguese in this document is illustrative. _(my call)_
- **i18n:** settings stay in the db, so each folder has its own language/currency. Order of gates in the renderer: start screen (no folder) → settings gate/onboarding (folder without settings) → app.
- **Backup (stage 2):** backup zips a `db.backup()` snapshot, the same primitive as publish. Restore must go through the folder session: restore into `work.db`, then publish, so the folder and other machines see it. The safety copy before restore can go to `backups/`.

## Tests

- **manifest/lock:** round-trip; invalid or unknown `format` is rejected; writes are atomic (a temp file is left untouched on a simulated crash).
- **open/reconcile:** each row of the reconcile table against temp folders; hash mismatch → "still syncing"; fresh foreign lock → `ask` called, cancel aborts; stale lock → no block; a newer schema is refused.
- **publish:** no change → no new revision; change → revision+1, hash matches, the db in the folder opens and has the data; the folder revision moved underneath → conflict, nothing overwritten, the loser lands in `backups/`; folder missing → error status, local data intact.
- **legacy:** migrates, the folder opens with the same rows, the legacy file is renamed rather than deleted.
- **recent:** max 10, dedupe, unavailable detection.
- **main:** IPC returns `NO_FOLDER` with no session; menu items are disabled without a folder (menu template built by a pure function).
- **renderer:** start screen shows recents and the legacy option only when applicable; the status indicator renders each state.
- `no-electron.test.ts` keeps passing with `src/core/folder/`.

## Left to the builder

Exact timings (debounce, heartbeat, stale threshold, retry backoff, quit timeout) within the ranges above; file and function names; how `ask` is typed; exact strings, spacing and icons beyond the sketches; whether the hash uses streaming; how menu accelerators map on Windows/Linux.
