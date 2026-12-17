/**
 * Contract between the Electron main process (electron/*.ts) and the React
 * renderer. Types only — safe to import from both sides.
 */

export type StoreName = 'notebooks' | 'cases' | 'tasks' | 'caseLinks' | 'caseMedia';

export const STORE_NAMES: readonly StoreName[] = [
  'notebooks',
  'cases',
  'tasks',
  'caseLinks',
  'caseMedia',
];

export interface StoredRecord {
  id: string;
  [key: string]: unknown;
}

export type BatchOp =
  | { type: 'put'; store: StoreName; record: StoredRecord }
  | { type: 'delete'; store: StoreName; id: string };

export type RawWorkspace = Record<StoreName, StoredRecord[]>;

export type BackupKind =
  | 'auto'
  | 'daily'
  | 'exit'
  | 'manual'
  | 'pre-upgrade'
  | 'pre-import'
  | 'pre-restore';

export interface BackupEntry {
  name: string;
  kind: BackupKind;
  createdAt: number;
  sizeBytes: number;
  caseCount: number | null;
  notebookCount: number | null;
}

export interface BackupSettings {
  intervalMin: number;
  secondaryDir: string;
}

export interface BackupStatus {
  lastBackupAt: number | null;
  lastBackupName: string | null;
  lastError: string | null;
  lastMirrorError: string | null;
  pendingChanges: boolean;
}

export interface DesktopInfo {
  appVersion: string;
  schemaVersion: number;
  dataDir: string;
  dbPath: string;
  backupDir: string;
  dbSizeBytes: number;
  /** Messages produced during startup (e.g. upgrade backup taken). */
  startupNotices: string[];
  /** Content of a legacy CaseNoteData/casenote-data.json awaiting one-time import. */
  legacyImport: { path: string; content: string } | null;
}

export interface DesktopApi {
  isDesktop: true;
  getInfo(): Promise<DesktopInfo>;
  db: {
    loadAll(): Promise<RawWorkspace>;
    get(store: StoreName, id: string): Promise<StoredRecord | null>;
    batch(ops: BatchOp[]): Promise<void>;
  };
  backup: {
    list(): Promise<BackupEntry[]>;
    create(kind: 'manual' | 'pre-import'): Promise<BackupEntry | null>;
    restore(name: string): Promise<void>;
    getSettings(): Promise<BackupSettings>;
    setSettings(next: Partial<BackupSettings>): Promise<BackupSettings>;
    chooseSecondaryDir(): Promise<string | null>;
    status(): Promise<BackupStatus>;
  };
  openFolder(which: 'data' | 'backup' | 'secondary'): Promise<void>;
  /** Called before the window closes: write any pending edits, then resolve. */
  onFlushRequest(handler: () => Promise<void>): void;
  markLegacyImported(): Promise<void>;
}

declare global {
  interface Window {
    casenoteDesktop?: DesktopApi;
  }
}

export function getDesktopApi(): DesktopApi | null {
  if (typeof window === 'undefined') return null;
  return window.casenoteDesktop?.isDesktop ? window.casenoteDesktop : null;
}
