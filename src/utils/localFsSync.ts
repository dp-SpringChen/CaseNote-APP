import type { CaseLink, CaseMedia, CasePriority, CaseRecord, CaseTask, Notebook } from '../types';
import { buildCaseCsv, buildCaseMarkdown, formatTimestamp } from './exportCases';
import { createZipBlob } from './zipBuilder';

export type LocalFolderKind = 'data' | 'backup';

export interface LocalBackupEntry {
  id: string;
  createdAt: string;
  caseCount: number;
  notebookCount: number;
  jsonContent: string;
}

export interface DirectoryBindResult {
  ok: boolean;
  handle?: FileSystemDirectoryHandle;
  folderName?: string;
  reason?: 'unsupported' | 'iframe_blocked' | 'file_protocol' | 'cancelled' | 'error';
  message?: string;
}

// Type augmentation for File System Access API
interface FSHandleWithPerm extends FileSystemDirectoryHandle {
  queryPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (opts: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}

const DB_NAME = 'casenote_local_fs_db';
const DB_VERSION = 1;
const STORE_HANDLES = 'handles';
const STORE_BACKUPS = 'local_backups';

function openLocalDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_HANDLES)) {
        db.createObjectStore(STORE_HANDLES);
      }
      if (!db.objectStoreNames.contains(STORE_BACKUPS)) {
        db.createObjectStore(STORE_BACKUPS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveDirectoryHandle(
  kind: LocalFolderKind,
  handle: FileSystemDirectoryHandle | null
): Promise<void> {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_HANDLES, 'readwrite');
    const store = tx.objectStore(STORE_HANDLES);
    if (handle) {
      store.put(handle, kind);
    } else {
      store.delete(kind);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadDirectoryHandle(
  kind: LocalFolderKind
): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openLocalDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_HANDLES, 'readonly');
      const req = tx.objectStore(STORE_HANDLES).get(kind);
      req.onsuccess = () => resolve((req.result as FileSystemDirectoryHandle) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function saveLocalBackupSnapshot(entry: LocalBackupEntry): Promise<void> {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BACKUPS, 'readwrite');
    const store = tx.objectStore(STORE_BACKUPS);
    store.put(entry);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function listLocalBackupSnapshots(): Promise<LocalBackupEntry[]> {
  try {
    const db = await openLocalDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BACKUPS, 'readonly');
      const req = tx.objectStore(STORE_BACKUPS).getAll();
      req.onsuccess = () => {
        const rows = (req.result as LocalBackupEntry[]) ?? [];
        rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        resolve(rows.slice(0, 20));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteLocalBackupSnapshot(id: string): Promise<void> {
  const db = await openLocalDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BACKUPS, 'readwrite');
    tx.objectStore(STORE_BACKUPS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function pickLocalDirectory(kind: LocalFolderKind): Promise<DirectoryBindResult> {
  if (window.location.protocol === 'file:') {
    return {
      ok: false,
      reason: 'file_protocol',
      message:
        '您目前是以雙擊 index.html (file://) 直接開啟離線版，瀏覽器安全原則不允許 file:// 直接綁定本機資料夾。若需自動寫入指定資料夾，請改以「啟動案卷筆記.bat」(本機 localhost 模式) 開啟，或使用下方的「打包工作區資料 (.zip)」/「立即建立本機備份快照」手動匯出存檔。',
    };
  }

  const picker = (
    window as unknown as {
      showDirectoryPicker?: (opts?: { id?: string; mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    }
  ).showDirectoryPicker;

  if (!picker) {
    return {
      ok: false,
      reason: 'unsupported',
      message: '目前瀏覽器不支援直接指定本機資料夾（建議使用新版 Chrome / Edge 桌面版），請改用打包下載或本機快照。',
    };
  }

  try {
    const handle = await picker({ id: `casenote-${kind}`, mode: 'readwrite' });
    await saveDirectoryHandle(kind, handle);
    return {
      ok: true,
      handle,
      folderName: handle.name,
    };
  } catch (err) {
    if (err instanceof DOMException) {
      if (err.name === 'AbortError') {
        return { ok: false, reason: 'cancelled' };
      }
      if (err.name === 'SecurityError') {
        return {
          ok: false,
          reason: 'iframe_blocked',
          message:
            '因目前頁面在預覽視窗內執行，瀏覽器限制直接存取本機資料夾。將程式打包或以本機桌面瀏覽器開啟後即可綁定本機資料夾；您現在仍可使用「打包資料 (.zip)」與「本機快照儲存」。',
        };
      }
    }
    return {
      ok: false,
      reason: 'error',
      message: err instanceof Error ? err.message : '無法綁定資料夾',
    };
  }
}

export async function queryDirectoryPermission(
  handle: FileSystemDirectoryHandle | null
): Promise<'granted' | 'prompt' | 'denied' | 'none'> {
  if (!handle) return 'none';
  const h = handle as FSHandleWithPerm;
  if (!h.queryPermission) return 'granted';
  try {
    return await h.queryPermission({ mode: 'readwrite' });
  } catch {
    return 'prompt';
  }
}

export async function requestDirectoryPermission(
  handle: FileSystemDirectoryHandle | null
): Promise<boolean> {
  if (!handle) return false;
  const h = handle as FSHandleWithPerm;
  if (!h.requestPermission) return true;
  try {
    const res = await h.requestPermission({ mode: 'readwrite' });
    return res === 'granted';
  } catch {
    return false;
  }
}

async function ensureWritePermission(handle: FileSystemDirectoryHandle): Promise<boolean> {
  const h = handle as FSHandleWithPerm;
  if (!h.queryPermission || !h.requestPermission) return true;
  const current = await h.queryPermission({ mode: 'readwrite' });
  if (current === 'granted') return true;
  const req = await h.requestPermission({ mode: 'readwrite' });
  return req === 'granted';
}

export async function writeFileToDirectory(
  handle: FileSystemDirectoryHandle,
  filename: string,
  content: string
): Promise<void> {
  const allowed = await ensureWritePermission(handle);
  if (!allowed) {
    throw new Error('尚未取得該本機資料夾的寫入權限，請點擊重新授權。');
  }
  const fileHandle = await handle.getFileHandle(filename, { create: true });
  const writable = await fileHandle.createWritable();
  await writable.write(content);
  await writable.close();
}

/* -------------------------------------------------------------------------- */
/* Portable Desktop Local-Server Bridge (/api/local-status, /api/local-write) */
/* -------------------------------------------------------------------------- */
export interface LocalBridgeStatus {
  available: boolean;
  serverVersion?: string;
  appDir: string;
  defaultDataDir: string;
  defaultBackupDir: string;
}

export async function checkLocalBridge(): Promise<LocalBridgeStatus> {
  if (typeof window === 'undefined' || window.location.protocol === 'file:') {
    return { available: false, appDir: '', defaultDataDir: '', defaultBackupDir: '' };
  }
  try {
    const res = await fetch('/api/local-status', { method: 'GET' });
    if (!res.ok) {
      return { available: false, appDir: '', defaultDataDir: '', defaultBackupDir: '' };
    }
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) {
      return { available: false, appDir: '', defaultDataDir: '', defaultBackupDir: '' };
    }
    const data = (await res.json()) as {
      ok?: boolean;
      version?: string;
      appDir?: string;
      defaultDataDir?: string;
      defaultBackupDir?: string;
    };
    if (!data.ok || !data.appDir) {
      return { available: false, appDir: '', defaultDataDir: '', defaultBackupDir: '' };
    }
    return {
      available: true,
      serverVersion: data.version,
      appDir: data.appDir,
      defaultDataDir: data.defaultDataDir ?? '',
      defaultBackupDir: data.defaultBackupDir ?? '',
    };
  } catch {
    return { available: false, appDir: '', defaultDataDir: '', defaultBackupDir: '' };
  }
}

export async function writeViaLocalBridge(
  dirPath: string,
  filename: string,
  content: string
): Promise<{ ok: boolean; fullPath?: string; error?: string }> {
  try {
    const res = await fetch('/api/local-write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dirPath, filename, content }),
    });
    const data = (await res.json()) as { ok?: boolean; fullPath?: string; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, fullPath: data.fullPath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '無法連線至本機寫入服務' };
  }
}

export async function readViaLocalBridge(
  dirPath: string,
  filename: string
): Promise<{ ok: boolean; exists?: boolean; fullPath?: string; content?: string; error?: string }> {
  try {
    const params = new URLSearchParams({ dirPath, filename });
    const res = await fetch(`/api/local-read?${params.toString()}`, { method: 'GET' });
    const data = (await res.json()) as {
      ok?: boolean;
      exists?: boolean;
      fullPath?: string;
      content?: string;
      error?: string;
    };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, exists: data.exists, fullPath: data.fullPath, content: data.content };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '無法連線至本機讀取服務' };
  }
}

/* -------------------------------------------------------------------------- */
/* Real-Time Crash-Recovery Draft (synchronous localStorage mirror)           */
/* -------------------------------------------------------------------------- */
const LIVE_DRAFT_KEY = 'casenote_live_draft_v1';

export interface LiveCaseDraft {
  caseId: string;
  title: string;
  customerIssue: string;
  caseCode: string;
  content: string;
  tags: string[];
  priority: CasePriority;
  updatedAt: number;
}

export function saveLiveDraft(draft: LiveCaseDraft): void {
  try {
    localStorage.setItem(LIVE_DRAFT_KEY, JSON.stringify(draft));
  } catch {
    // Ignore quota errors
  }
}

export function loadLiveDraft(): LiveCaseDraft | null {
  try {
    const raw = localStorage.getItem(LIVE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LiveCaseDraft>;
    if (!parsed || typeof parsed.caseId !== 'string' || typeof parsed.updatedAt !== 'number') {
      return null;
    }
    return {
      caseId: parsed.caseId,
      title: typeof parsed.title === 'string' ? parsed.title : '',
      customerIssue: typeof parsed.customerIssue === 'string' ? parsed.customerIssue : '',
      caseCode: typeof parsed.caseCode === 'string' ? parsed.caseCode : '',
      content: typeof parsed.content === 'string' ? parsed.content : '',
      tags: Array.isArray(parsed.tags) ? parsed.tags.map(String) : [],
      priority: parsed.priority === 'high' ? 'high' : 'normal',
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return null;
  }
}

export function clearLiveDraft(caseId?: string): void {
  try {
    if (caseId) {
      const existing = loadLiveDraft();
      if (existing && existing.caseId !== caseId) return;
    }
    localStorage.removeItem(LIVE_DRAFT_KEY);
  } catch {
    // Ignore
  }
}

export function buildFullWorkspaceBackupJson(
  notebooks: Notebook[],
  cases: CaseRecord[],
  tasksByCase: Record<string, CaseTask[]>,
  linksByCase: Record<string, CaseLink[]>,
  mediaByCase?: Record<string, CaseMedia[]>
): string {
  const nbMap = new Map(notebooks.map((n) => [n.id, n.name]));
  const payload = {
    schemaVersion: 2,
    exportedAt: new Date().toISOString(),
    notebooks: notebooks.map((n) => ({
      name: n.name,
      description: n.description,
      color: n.color,
      sortOrder: n.sortOrder,
    })),
    cases: cases.map((c) => ({
      caseCode: c.caseCode,
      title: c.title,
      customerIssue: c.customerIssue ?? '',
      notebook: nbMap.get(c.notebookId) ?? '預設記事本',
      status: c.status,
      priority: c.priority,
      tags: c.tags,
      content: c.content,
      createdAt: formatTimestamp(c.createdAt),
      updatedAt: formatTimestamp(c.updatedAt),
      archivedAt: c.archivedAt ? formatTimestamp(c.archivedAt) : null,
      tasks: (tasksByCase[c.id] ?? []).map((t) => ({
        title: t.title,
        completed: t.completed,
      })),
      links: (linksByCase[c.id] ?? []).map((l) => ({
        label: l.label,
        url: l.url,
      })),
      media: (mediaByCase?.[c.id] ?? []).map((m) => ({
        caption: m.caption,
        src: m.src,
      })),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function buildPortableDataZipBlob(
  notebooks: Notebook[],
  cases: CaseRecord[],
  tasksByCase: Record<string, CaseTask[]>,
  linksByCase: Record<string, CaseLink[]>,
  mediaByCase: Record<string, CaseMedia[]>,
  hints?: { dataPathHint?: string; backupPathHint?: string }
): Blob {
  const now = new Date();
  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(
    now.getMinutes()
  ).padStart(2, '0')}`;

  const fullJson = buildFullWorkspaceBackupJson(
    notebooks,
    cases,
    tasksByCase,
    linksByCase,
    mediaByCase
  );
  const mdText = buildCaseMarkdown(cases, notebooks, tasksByCase, linksByCase);
  const csvText = buildCaseCsv(cases, notebooks, tasksByCase);

  const readme = [
    '案卷筆記 CaseNote — 桌機攜帶版資料與備份封存包',
    `打包時間：${now.toLocaleString('zh-TW', { hour12: false })}`,
    `記事本數量：${notebooks.length}`,
    `案件數量：${cases.length}`,
    '',
    '資料夾結構說明：',
    '- data/casenote-data.json ：完整工作區資料（含記事本、案件、任務、連結與附圖）',
    `- backups/casenote-backup-${stamp}.json ：時間戳記備份快照`,
    '- export/案卷總覽.md ：Markdown 可讀文字版',
    '- export/案卷清單.csv ：Excel 相容表格（UTF-8 BOM）',
    ...(hints?.dataPathHint ? [`\n設定之資料路徑備忘：${hints.dataPathHint}`] : []),
    ...(hints?.backupPathHint ? [`設定之備份路徑備忘：${hints.backupPathHint}`] : []),
    '',
    '還原方式：在案卷筆記頂部點擊「匯入」，選擇 data/casenote-data.json 即可完整還原。',
  ].join('\r\n');

  return createZipBlob([
    { path: 'data/casenote-data.json', content: fullJson },
    { path: `backups/casenote-backup-${stamp}.json`, content: fullJson },
    { path: 'export/案卷總覽.md', content: mdText },
    { path: 'export/案卷清單.csv', content: csvText },
    { path: '使用說明.txt', content: readme },
  ]);
}
