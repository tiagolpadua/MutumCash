import type { OpInput, OpName, OpOutput } from '@shared/api';
import type { Result } from '@shared/errors';
import type { FolderState } from '@shared/folder';
import type {
  AutoBackupResult,
  BackupConfig,
  BackupInspectionSummary,
  BackupResult,
} from '@shared/schemas/backup';
import type { ThemeSource } from '@shared/theme';

declare global {
  interface Window {
    api: {
      invoke<K extends OpName>(
        name: K,
        input: OpInput<K>,
      ): Promise<Result<OpOutput<K>>>;
      onDataChanged(cb: () => void): () => void;
      theme: {
        get(): Promise<ThemeSource>;
        set(source: ThemeSource): Promise<void>;
      };
      folder: {
        state(): Promise<FolderState>;
        create(): Promise<void>;
        open(): Promise<void>;
        openRecent(path: string): Promise<void>;
        removeRecent(path: string): Promise<void>;
        migrateLegacy(): Promise<void>;
        close(): Promise<boolean>;
        publishNow(): Promise<void>;
        resolveConflict(choice: 'useFolder' | 'keepMine'): Promise<void>;
        reveal(): Promise<void>;
        onChanged(cb: (s: FolderState) => void): () => void;
      };
      backup: {
        status(): Promise<Result<{ lastAuto: AutoBackupResult | null }>>;
        getConfig(): Promise<Result<BackupConfig>>;
        setConfig(cfg: BackupConfig): Promise<Result<BackupConfig>>;
        pickFolder(): Promise<Result<BackupConfig | null>>;
        saveAs(): Promise<Result<BackupResult | null>>;
        inspect(
          arg: { path: string } | { pick: true },
        ): Promise<Result<BackupInspectionSummary | null>>;
        restore(token: string): Promise<Result<{ createdAt: string }>>;
        onChanged(cb: () => void): () => void;
      };
    };
  }
}
