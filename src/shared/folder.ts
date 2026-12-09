/** Entry stored in `recent.json` representing a recently opened data folder. */
export type RecentEntry = {
  path: string;
  name: string;
  folderId: string;
  lastOpenedAt: string;
};

/** Synchronization state of the currently open data folder session. */
export type SyncStatus =
  | { state: 'saved'; at: string }
  | { state: 'saving' }
  | { state: 'error'; reason: string; lastSavedAt: string | null }
  | { state: 'conflict'; folderBy: string | null; folderAt: string | null };

/** Overall folder state pushed from the main process to the renderer. */
export type FolderState =
  | {
      kind: 'none';
      recents: (RecentEntry & { available: boolean })[];
      hasLegacy: boolean;
    }
  | {
      kind: 'open';
      name: string;
      path: string;
      status: SyncStatus;
      conflictCopies: string[];
    };
