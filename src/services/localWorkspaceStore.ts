import {
  SCHEMA_LIMITS,
  type CaseLink,
  type CaseMedia,
  type CasePriority,
  type CaseRecord,
  type CaseTask,
  type Notebook,
  type NotebookColor,
} from '../types';
import type { ParsedImportBundle } from '../utils/importCases';

const DB_NAME = 'casenote_local_workspace_v1';
const DB_VERSION = 1;

const STORES = {
  notebooks: 'notebooks',
  cases: 'cases',
  tasks: 'tasks',
  caseLinks: 'caseLinks',
  caseMedia: 'caseMedia',
} as const;

type StoreName = (typeof STORES)[keyof typeof STORES];

export interface WorkspaceSnapshot {
  notebooks: Notebook[];
  cases: CaseRecord[];
  tasks: CaseTask[];
  links: CaseLink[];
  media: CaseMedia[];
}

function genId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

function clampStr(val: string, max: number): string {
  return val.trim().slice(0, max);
}

function openWorkspaceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.notebooks)) {
        db.createObjectStore(STORES.notebooks, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.cases)) {
        db.createObjectStore(STORES.cases, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.tasks)) {
        db.createObjectStore(STORES.tasks, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.caseLinks)) {
        db.createObjectStore(STORES.caseLinks, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORES.caseMedia)) {
        db.createObjectStore(STORES.caseMedia, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getAllFromStore<T>(db: IDBDatabase, storeName: StoreName): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

async function putRecord<T>(storeName: StoreName, record: T): Promise<void> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getRecord<T>(storeName: StoreName, id: string): Promise<T | undefined> {
  const db = await openWorkspaceDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

export async function loadWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  const db = await openWorkspaceDb();
  const [notebooks, cases, tasks, links, media] = await Promise.all([
    getAllFromStore<Notebook>(db, STORES.notebooks),
    getAllFromStore<CaseRecord>(db, STORES.cases),
    getAllFromStore<CaseTask>(db, STORES.tasks),
    getAllFromStore<CaseLink>(db, STORES.caseLinks),
    getAllFromStore<CaseMedia>(db, STORES.caseMedia),
  ]);

  notebooks.sort((a, b) => a.sortOrder - b.sortOrder);
  return { notebooks, cases, tasks, links, media };
}

/* -------------------------------------------------------------------------- */
/* Notebooks                                                                  */
/* -------------------------------------------------------------------------- */
export async function createNotebook(input: {
  name: string;
  description: string;
  color: NotebookColor;
  sortOrder: number;
}): Promise<Notebook> {
  const now = Date.now();
  const record: Notebook = {
    id: genId('nb'),
    ownerId: 'local',
    name: clampStr(input.name, SCHEMA_LIMITS.NOTEBOOK_NAME_MAX) || '未命名記事本',
    description: clampStr(input.description, SCHEMA_LIMITS.NOTEBOOK_DESC_MAX),
    color: input.color,
    sortOrder: Math.max(0, Math.min(100000, Math.round(input.sortOrder))),
    createdAt: now,
    updatedAt: now,
  };
  await putRecord(STORES.notebooks, record);
  return record;
}

export async function updateNotebook(
  notebookId: string,
  input: { name: string; description: string; color: NotebookColor }
): Promise<void> {
  const existing = await getRecord<Notebook>(STORES.notebooks, notebookId);
  if (!existing) return;
  await putRecord(STORES.notebooks, {
    ...existing,
    name: clampStr(input.name, SCHEMA_LIMITS.NOTEBOOK_NAME_MAX) || existing.name,
    description: clampStr(input.description, SCHEMA_LIMITS.NOTEBOOK_DESC_MAX),
    color: input.color,
    updatedAt: Date.now(),
  });
}

export async function deleteNotebookAndHandleCases(
  notebookId: string,
  targetNotebookId: string | null
): Promise<void> {
  const db = await openWorkspaceDb();
  const [allCases, allTasks, allLinks, allMedia] = await Promise.all([
    getAllFromStore<CaseRecord>(db, STORES.cases),
    getAllFromStore<CaseTask>(db, STORES.tasks),
    getAllFromStore<CaseLink>(db, STORES.caseLinks),
    getAllFromStore<CaseMedia>(db, STORES.caseMedia),
  ]);

  const affectedCases = allCases.filter((c) => c.notebookId === notebookId);
  const now = Date.now();

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORES.notebooks, STORES.cases, STORES.tasks, STORES.caseLinks, STORES.caseMedia],
      'readwrite'
    );
    const nbStore = tx.objectStore(STORES.notebooks);
    const caseStore = tx.objectStore(STORES.cases);
    const taskStore = tx.objectStore(STORES.tasks);
    const linkStore = tx.objectStore(STORES.caseLinks);
    const mediaStore = tx.objectStore(STORES.caseMedia);

    const deletedCaseIds = new Set<string>();
    for (const c of affectedCases) {
      if (targetNotebookId === '__trash__') {
        if (c.status !== 'trashed') {
          caseStore.put({
            ...c,
            status: 'trashed',
            previousStatus: c.status === 'archived' ? 'archived' : 'pending',
            deletedAt: now,
            updatedAt: now,
          });
        }
      } else if (targetNotebookId) {
        caseStore.put({ ...c, notebookId: targetNotebookId, updatedAt: now });
      } else {
        deletedCaseIds.add(c.id);
        caseStore.delete(c.id);
      }
    }

    if (deletedCaseIds.size > 0) {
      for (const t of allTasks) {
        if (deletedCaseIds.has(t.caseId)) taskStore.delete(t.id);
      }
      for (const l of allLinks) {
        if (deletedCaseIds.has(l.caseId)) linkStore.delete(l.id);
      }
      for (const m of allMedia) {
        if (deletedCaseIds.has(m.caseId)) mediaStore.delete(m.id);
      }
    }

    nbStore.delete(notebookId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* -------------------------------------------------------------------------- */
/* Cases                                                                      */
/* -------------------------------------------------------------------------- */
export async function createCase(input: {
  notebookId: string;
  caseCode: string;
  title: string;
  customerIssue?: string;
  content: string;
  priority: CasePriority;
  tags: string[];
}): Promise<CaseRecord> {
  const now = Date.now();
  const record: CaseRecord = {
    id: genId('case'),
    ownerId: 'local',
    notebookId: input.notebookId,
    caseCode: clampStr(input.caseCode, SCHEMA_LIMITS.CASE_CODE_MAX) || 'CASE-001',
    title: clampStr(input.title, SCHEMA_LIMITS.CASE_TITLE_MAX),
    customerIssue: (input.customerIssue ?? '').slice(0, SCHEMA_LIMITS.CUSTOMER_ISSUE_MAX),
    content: input.content.slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX),
    status: 'pending',
    priority: input.priority,
    tags: input.tags
      .map((t) => clampStr(t, SCHEMA_LIMITS.CASE_TAG_LEN_MAX))
      .filter(Boolean)
      .slice(0, SCHEMA_LIMITS.CASE_TAGS_MAX),
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
  };
  await putRecord(STORES.cases, record);
  return record;
}

export async function updateCaseDetails(
  caseId: string,
  input: {
    title: string;
    customerIssue: string;
    content: string;
    caseCode: string;
    tags: string[];
    priority: CasePriority;
  }
): Promise<void> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return;
  await putRecord(STORES.cases, {
    ...existing,
    title: clampStr(input.title, SCHEMA_LIMITS.CASE_TITLE_MAX),
    customerIssue: input.customerIssue.slice(0, SCHEMA_LIMITS.CUSTOMER_ISSUE_MAX),
    content: input.content.slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX),
    caseCode: clampStr(input.caseCode, SCHEMA_LIMITS.CASE_CODE_MAX) || existing.caseCode,
    tags: input.tags
      .map((t) => clampStr(t, SCHEMA_LIMITS.CASE_TAG_LEN_MAX))
      .filter(Boolean)
      .slice(0, SCHEMA_LIMITS.CASE_TAGS_MAX),
    priority: input.priority,
    updatedAt: Date.now(),
  });
}

export async function moveCaseToNotebook(caseId: string, notebookId: string): Promise<void> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return;
  await putRecord(STORES.cases, {
    ...existing,
    notebookId,
    updatedAt: Date.now(),
  });
}

export async function toggleCasePriority(caseId: string, priority: CasePriority): Promise<void> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return;
  await putRecord(STORES.cases, {
    ...existing,
    priority,
    updatedAt: Date.now(),
  });
}

export async function archiveCase(caseId: string): Promise<void> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return;
  const now = Date.now();
  await putRecord(STORES.cases, {
    ...existing,
    status: 'archived',
    archivedAt: now,
    updatedAt: now,
  });
}

export async function reopenCase(caseId: string): Promise<void> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return;
  await putRecord(STORES.cases, {
    ...existing,
    status: 'pending',
    archivedAt: null,
    updatedAt: Date.now(),
  });
}

export async function moveCaseToTrash(caseId: string): Promise<void> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing || existing.status === 'trashed') return;
  const now = Date.now();
  await putRecord(STORES.cases, {
    ...existing,
    status: 'trashed',
    previousStatus: existing.status === 'archived' ? 'archived' : 'pending',
    deletedAt: now,
    updatedAt: now,
  });
}

export async function restoreCaseFromTrash(caseId: string): Promise<void> {
  const db = await openWorkspaceDb();
  const [existing, allNotebooks] = await Promise.all([
    getRecord<CaseRecord>(STORES.cases, caseId),
    getAllFromStore<Notebook>(db, STORES.notebooks),
  ]);
  if (!existing || existing.status !== 'trashed') return;

  let targetNotebookId = existing.notebookId;
  const nbExists = allNotebooks.some((n) => n.id === targetNotebookId);
  if (!nbExists) {
    if (allNotebooks.length > 0) {
      allNotebooks.sort((a, b) => a.sortOrder - b.sortOrder);
      targetNotebookId = allNotebooks[0].id;
    } else {
      const fallbackNb = await createNotebook({
        name: '預設記事本',
        description: '還原案件時自動建立的記事本',
        color: 'cobalt',
        sortOrder: 1,
      });
      targetNotebookId = fallbackNb.id;
    }
  }

  const restoredStatus = existing.previousStatus === 'archived' ? 'archived' : 'pending';
  await putRecord(STORES.cases, {
    ...existing,
    notebookId: targetNotebookId,
    status: restoredStatus,
    deletedAt: null,
    previousStatus: undefined,
    updatedAt: Date.now(),
  });
}

export async function emptyTrashCascade(): Promise<number> {
  const db = await openWorkspaceDb();
  const [allCases, allTasks, allLinks, allMedia] = await Promise.all([
    getAllFromStore<CaseRecord>(db, STORES.cases),
    getAllFromStore<CaseTask>(db, STORES.tasks),
    getAllFromStore<CaseLink>(db, STORES.caseLinks),
    getAllFromStore<CaseMedia>(db, STORES.caseMedia),
  ]);

  const trashedIds = new Set(allCases.filter((c) => c.status === 'trashed').map((c) => c.id));
  if (trashedIds.size === 0) return 0;

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORES.cases, STORES.tasks, STORES.caseLinks, STORES.caseMedia],
      'readwrite'
    );
    for (const id of trashedIds) {
      tx.objectStore(STORES.cases).delete(id);
    }
    for (const t of allTasks) {
      if (trashedIds.has(t.caseId)) tx.objectStore(STORES.tasks).delete(t.id);
    }
    for (const l of allLinks) {
      if (trashedIds.has(l.caseId)) tx.objectStore(STORES.caseLinks).delete(l.id);
    }
    for (const m of allMedia) {
      if (trashedIds.has(m.caseId)) tx.objectStore(STORES.caseMedia).delete(m.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return trashedIds.size;
}

export async function deleteCaseCascade(caseId: string): Promise<void> {
  const db = await openWorkspaceDb();
  const [allTasks, allLinks, allMedia] = await Promise.all([
    getAllFromStore<CaseTask>(db, STORES.tasks),
    getAllFromStore<CaseLink>(db, STORES.caseLinks),
    getAllFromStore<CaseMedia>(db, STORES.caseMedia),
  ]);

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORES.cases, STORES.tasks, STORES.caseLinks, STORES.caseMedia],
      'readwrite'
    );
    tx.objectStore(STORES.cases).delete(caseId);
    for (const t of allTasks) {
      if (t.caseId === caseId) tx.objectStore(STORES.tasks).delete(t.id);
    }
    for (const l of allLinks) {
      if (l.caseId === caseId) tx.objectStore(STORES.caseLinks).delete(l.id);
    }
    for (const m of allMedia) {
      if (m.caseId === caseId) tx.objectStore(STORES.caseMedia).delete(m.id);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* -------------------------------------------------------------------------- */
/* Tasks                                                                      */
/* -------------------------------------------------------------------------- */
export async function createTask(input: {
  caseId: string;
  title: string;
  sortOrder: number;
}): Promise<CaseTask> {
  const now = Date.now();
  const record: CaseTask = {
    id: genId('task'),
    ownerId: 'local',
    caseId: input.caseId,
    title: clampStr(input.title, SCHEMA_LIMITS.TASK_TITLE_MAX),
    completed: false,
    sortOrder: Math.max(0, Math.min(10000000, Math.round(input.sortOrder))),
    createdAt: now,
    updatedAt: now,
  };
  await putRecord(STORES.tasks, record);
  return record;
}

export async function updateTaskTitle(taskId: string, title: string): Promise<void> {
  const existing = await getRecord<CaseTask>(STORES.tasks, taskId);
  if (!existing) return;
  await putRecord(STORES.tasks, {
    ...existing,
    title: clampStr(title, SCHEMA_LIMITS.TASK_TITLE_MAX),
    updatedAt: Date.now(),
  });
}

export async function toggleTaskCompleted(taskId: string, completed: boolean): Promise<void> {
  const existing = await getRecord<CaseTask>(STORES.tasks, taskId);
  if (!existing) return;
  await putRecord(STORES.tasks, {
    ...existing,
    completed,
    updatedAt: Date.now(),
  });
}

export async function swapTaskOrder(
  taskA: { id: string; sortOrder: number },
  taskB: { id: string; sortOrder: number }
): Promise<void> {
  const [recA, recB] = await Promise.all([
    getRecord<CaseTask>(STORES.tasks, taskA.id),
    getRecord<CaseTask>(STORES.tasks, taskB.id),
  ]);
  if (!recA || !recB) return;
  const now = Date.now();
  const db = await openWorkspaceDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.tasks, 'readwrite');
    tx.objectStore(STORES.tasks).put({ ...recA, sortOrder: taskB.sortOrder, updatedAt: now });
    tx.objectStore(STORES.tasks).put({ ...recB, sortOrder: taskA.sortOrder, updatedAt: now });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function moveTaskToCase(
  taskId: string,
  targetCaseId: string,
  newSortOrder: number
): Promise<void> {
  const existing = await getRecord<CaseTask>(STORES.tasks, taskId);
  if (!existing) return;
  await putRecord(STORES.tasks, {
    ...existing,
    caseId: targetCaseId,
    sortOrder: Math.max(0, Math.min(10000000, Math.round(newSortOrder))),
    updatedAt: Date.now(),
  });
}

export async function deleteTask(taskId: string): Promise<void> {
  const db = await openWorkspaceDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.tasks, 'readwrite');
    tx.objectStore(STORES.tasks).delete(taskId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* -------------------------------------------------------------------------- */
/* Links & Media                                                              */
/* -------------------------------------------------------------------------- */
export async function createCaseLink(input: {
  caseId: string;
  label: string;
  url: string;
}): Promise<CaseLink> {
  const now = Date.now();
  const normalizedUrl = input.url.trim().match(/^https?:\/\//i)
    ? input.url.trim()
    : `https://${input.url.trim()}`;

  const record: CaseLink = {
    id: genId('link'),
    ownerId: 'local',
    caseId: input.caseId,
    label: clampStr(input.label, SCHEMA_LIMITS.LINK_LABEL_MAX) || normalizedUrl.slice(0, 60),
    url: normalizedUrl.slice(0, SCHEMA_LIMITS.LINK_URL_MAX),
    createdAt: now,
    updatedAt: now,
  };
  await putRecord(STORES.caseLinks, record);
  return record;
}

export async function deleteCaseLink(linkId: string): Promise<void> {
  const db = await openWorkspaceDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.caseLinks, 'readwrite');
    tx.objectStore(STORES.caseLinks).delete(linkId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function createCaseMedia(input: {
  caseId: string;
  caption: string;
  src: string;
}): Promise<CaseMedia> {
  const now = Date.now();
  const record: CaseMedia = {
    id: genId('media'),
    ownerId: 'local',
    caseId: input.caseId,
    caption: clampStr(input.caption, SCHEMA_LIMITS.MEDIA_CAPTION_MAX),
    src: input.src.slice(0, SCHEMA_LIMITS.MEDIA_SRC_MAX),
    createdAt: now,
    updatedAt: now,
  };
  await putRecord(STORES.caseMedia, record);
  return record;
}

export async function updateCaseMediaCaption(mediaId: string, caption: string): Promise<void> {
  const existing = await getRecord<CaseMedia>(STORES.caseMedia, mediaId);
  if (!existing) return;
  await putRecord(STORES.caseMedia, {
    ...existing,
    caption: clampStr(caption, SCHEMA_LIMITS.MEDIA_CAPTION_MAX),
    updatedAt: Date.now(),
  });
}

export async function deleteCaseMedia(mediaId: string): Promise<void> {
  const db = await openWorkspaceDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORES.caseMedia, 'readwrite');
    tx.objectStore(STORES.caseMedia).delete(mediaId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

/* -------------------------------------------------------------------------- */
/* Seed Starter Workspace & Import Bundle                                     */
/* -------------------------------------------------------------------------- */
export async function seedStarterWorkspace(): Promise<void> {
  const now = Date.now();
  const nb1: Notebook = {
    id: genId('nb'),
    ownerId: 'local',
    name: '客戶服務與異常追蹤',
    description: '日常客戶問題立案、客訴回覆與處理紀錄',
    color: 'cobalt',
    sortOrder: 1,
    createdAt: now,
    updatedAt: now,
  };
  const nb2: Notebook = {
    id: genId('nb'),
    ownerId: 'local',
    name: '採購與專案事務',
    description: '廠商詢價、合約確認及交期跟催',
    color: 'emerald',
    sortOrder: 2,
    createdAt: now,
    updatedAt: now,
  };

  const year = new Date().getFullYear();
  const c1: CaseRecord = {
    id: genId('case'),
    ownerId: 'local',
    notebookId: nb1.id,
    caseCode: `CASE-${year}-001`,
    title: '華泰企業 3 月系統登入異常排查',
    customerIssue:
      '華泰企業窗口反應：部分內部同仁自今日上午起使用 ERP 匯出對帳單時出現逾時錯誤，急需協助確認帳號權限與報表狀態。',
    content: `[${year}/03/18 09:30] 客戶反映部分帳號無法登入系統並跳出逾時。\n[${year}/03/18 10:15] 已協助重設測試帳號並確認為單一閘道快取過期，先請客戶端清除快取重試。\n\n待確認事項：\n- 追蹤下午 3 點後是否仍有錯誤回報。`,
    status: 'pending',
    priority: 'high',
    tags: ['系統異常', '重點客戶'],
    createdAt: now - 3600000,
    updatedAt: now - 1800000,
    archivedAt: null,
  };
  const c2: CaseRecord = {
    id: genId('case'),
    ownerId: 'local',
    notebookId: nb2.id,
    caseCode: `CASE-${year}-002`,
    title: '第二季辦公設備續約報價核對',
    customerIssue: '採購單位需於本月底前核對備品交付時程與合約條款修訂。',
    content: '已收到廠商最新報價單 PDF，價格與去年持平，等待法務確認續約條款後即可結案歸檔。',
    status: 'pending',
    priority: 'normal',
    tags: ['採購', '合約'],
    createdAt: now - 7200000,
    updatedAt: now - 3600000,
    archivedAt: null,
  };
  const c3: CaseRecord = {
    id: genId('case'),
    ownerId: 'local',
    notebookId: nb1.id,
    caseCode: `CASE-${year}-003`,
    title: '大安門市 POS 印表機連線問題',
    customerIssue: '大安門市早班收銀台開機後無法偵測出單機，影響結帳作業。',
    content: '電話引導店長重新插拔網路線並指定固定 IP 後已恢復正常出單，結案歸檔。',
    status: 'archived',
    priority: 'normal',
    tags: ['硬體支援', '門市'],
    createdAt: now - 86400000,
    updatedAt: now - 43200000,
    archivedAt: now - 43200000,
  };

  const t1: CaseTask = {
    id: genId('task'),
    ownerId: 'local',
    caseId: c1.id,
    title: '下午 15:00 回電華泰企業資訊部確認登入狀態',
    completed: false,
    sortOrder: 10,
    createdAt: now,
    updatedAt: now,
  };
  const t2: CaseTask = {
    id: genId('task'),
    ownerId: 'local',
    caseId: c1.id,
    title: '整理故障原因簡報附於結案紀錄',
    completed: false,
    sortOrder: 20,
    createdAt: now,
    updatedAt: now,
  };
  const t3: CaseTask = {
    id: genId('task'),
    ownerId: 'local',
    caseId: c2.id,
    title: '寄出修訂版合約給供應商窗口確認',
    completed: false,
    sortOrder: 10,
    createdAt: now,
    updatedAt: now,
  };

  const db = await openWorkspaceDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORES.notebooks, STORES.cases, STORES.tasks], 'readwrite');
    tx.objectStore(STORES.notebooks).put(nb1);
    tx.objectStore(STORES.notebooks).put(nb2);
    tx.objectStore(STORES.cases).put(c1);
    tx.objectStore(STORES.cases).put(c2);
    tx.objectStore(STORES.cases).put(c3);
    tx.objectStore(STORES.tasks).put(t1);
    tx.objectStore(STORES.tasks).put(t2);
    tx.objectStore(STORES.tasks).put(t3);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function importWorkspaceBundle(
  bundle: ParsedImportBundle,
  options: {
    existingNotebooks: Notebook[];
    existingCases: CaseRecord[];
    fallbackNotebookId: string | null;
    skipDuplicateCodes: boolean;
  }
): Promise<{ importedCases: number; skippedCases: number; createdNotebooks: number }> {
  const nbNameToId = new Map<string, string>();
  for (const nb of options.existingNotebooks) {
    nbNameToId.set(nb.name.trim(), nb.id);
  }

  const existingCodes = new Set(
    options.existingCases.map((c) => c.caseCode.trim().toLowerCase())
  );

  const neededNbNames = new Set<string>();
  for (const spec of bundle.notebooks) {
    if (!nbNameToId.has(spec.name.trim())) {
      neededNbNames.add(spec.name.trim());
    }
  }
  for (const c of bundle.cases) {
    const nbName = c.notebookName.trim();
    if (nbName && !nbNameToId.has(nbName)) {
      neededNbNames.add(nbName);
    }
  }
  if (neededNbNames.size === 0 && !options.fallbackNotebookId) {
    neededNbNames.add('預設記事本');
  }

  const now = Date.now();
  let createdNotebooks = 0;
  let nextNbSort =
    options.existingNotebooks.reduce((m, n) => Math.max(m, n.sortOrder), 0) + 1;
  let defaultNbId = options.fallbackNotebookId ?? options.existingNotebooks[0]?.id ?? '';
  const nbSpecsByName = new Map(bundle.notebooks.map((n) => [n.name.trim(), n]));

  const newNotebooks: Notebook[] = [];
  for (const name of neededNbNames) {
    const spec = nbSpecsByName.get(name);
    const id = genId('nb');
    newNotebooks.push({
      id,
      ownerId: 'local',
      name: clampStr(name, SCHEMA_LIMITS.NOTEBOOK_NAME_MAX) || '匯入記事本',
      description: clampStr(spec?.description ?? '', SCHEMA_LIMITS.NOTEBOOK_DESC_MAX),
      color: spec?.color ?? 'cobalt',
      sortOrder: nextNbSort,
      createdAt: now,
      updatedAt: now,
    });
    nextNbSort += 1;
    nbNameToId.set(name, id);
    if (!defaultNbId) defaultNbId = id;
    createdNotebooks += 1;
  }

  const newCases: CaseRecord[] = [];
  const newTasks: CaseTask[] = [];
  const newLinks: CaseLink[] = [];
  const newMedia: CaseMedia[] = [];
  let skippedCases = 0;

  for (const c of bundle.cases) {
    if (options.skipDuplicateCodes && existingCodes.has(c.caseCode.trim().toLowerCase())) {
      skippedCases += 1;
      continue;
    }
    const targetNbId =
      (c.notebookName.trim() ? nbNameToId.get(c.notebookName.trim()) : undefined) ?? defaultNbId;
    const caseId = genId('case');

    newCases.push({
      id: caseId,
      ownerId: 'local',
      notebookId: targetNbId,
      caseCode: clampStr(c.caseCode, SCHEMA_LIMITS.CASE_CODE_MAX) || 'IMP-001',
      title: clampStr(c.title, SCHEMA_LIMITS.CASE_TITLE_MAX),
      customerIssue: c.customerIssue.slice(0, SCHEMA_LIMITS.CUSTOMER_ISSUE_MAX),
      content: c.content.slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX),
      status: c.status,
      priority: c.priority,
      tags: c.tags
        .map((t) => clampStr(t, SCHEMA_LIMITS.CASE_TAG_LEN_MAX))
        .filter(Boolean)
        .slice(0, SCHEMA_LIMITS.CASE_TAGS_MAX),
      createdAt: now,
      updatedAt: now,
      archivedAt: c.status === 'archived' ? now : null,
      deletedAt: c.status === 'trashed' ? now : null,
    });
    existingCodes.add(c.caseCode.trim().toLowerCase());

    c.tasks.forEach((t, idx) => {
      newTasks.push({
        id: genId('task'),
        ownerId: 'local',
        caseId,
        title: clampStr(t.title, SCHEMA_LIMITS.TASK_TITLE_MAX),
        completed: t.completed,
        sortOrder: (idx + 1) * 10,
        createdAt: now,
        updatedAt: now,
      });
    });

    c.links.forEach((l) => {
      newLinks.push({
        id: genId('link'),
        ownerId: 'local',
        caseId,
        label: clampStr(l.label, SCHEMA_LIMITS.LINK_LABEL_MAX) || l.url.slice(0, 60),
        url: l.url.slice(0, SCHEMA_LIMITS.LINK_URL_MAX),
        createdAt: now,
        updatedAt: now,
      });
    });

    (c.media ?? []).forEach((m) => {
      newMedia.push({
        id: genId('media'),
        ownerId: 'local',
        caseId,
        caption: clampStr(m.caption, SCHEMA_LIMITS.MEDIA_CAPTION_MAX),
        src: m.src.slice(0, SCHEMA_LIMITS.MEDIA_SRC_MAX),
        createdAt: now,
        updatedAt: now,
      });
    });
  }

  const db = await openWorkspaceDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(
      [STORES.notebooks, STORES.cases, STORES.tasks, STORES.caseLinks, STORES.caseMedia],
      'readwrite'
    );
    for (const nb of newNotebooks) tx.objectStore(STORES.notebooks).put(nb);
    for (const cs of newCases) tx.objectStore(STORES.cases).put(cs);
    for (const t of newTasks) tx.objectStore(STORES.tasks).put(t);
    for (const l of newLinks) tx.objectStore(STORES.caseLinks).put(l);
    for (const m of newMedia) tx.objectStore(STORES.caseMedia).put(m);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return {
    importedCases: newCases.length,
    skippedCases,
    createdNotebooks,
  };
}
