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
import type { BatchOp, StoreName, StoredRecord } from '../desktop/desktopApi';
import type { ImportedCaseSpec, ParsedImportBundle } from '../utils/importCases';
import { attachmentsToHtml, contentToHtml } from '../utils/richContent';
import { getTimestampMillis } from '../utils/exportCases';
import { storage } from './storageBackend';

const STORES = {
  notebooks: 'notebooks',
  cases: 'cases',
  tasks: 'tasks',
  caseLinks: 'caseLinks',
  caseMedia: 'caseMedia',
} as const satisfies Record<string, StoreName>;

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

/* -------------------------------------------------------------------------- */
/* Storage primitives                                                         */
/* -------------------------------------------------------------------------- */
function put(store: StoreName, record: object): BatchOp {
  return { type: 'put', store, record: record as StoredRecord };
}

function del(store: StoreName, id: string): BatchOp {
  return { type: 'delete', store, id };
}

async function putRecord(store: StoreName, record: object): Promise<void> {
  await storage.batch([put(store, record)]);
}

async function getRecord<T>(store: StoreName, id: string): Promise<T | undefined> {
  const rec = await storage.get(store, id);
  return (rec ?? undefined) as T | undefined;
}

export async function loadWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  const raw = await storage.loadAll();
  const notebooks = raw.notebooks as unknown as Notebook[];
  notebooks.sort((a, b) => a.sortOrder - b.sortOrder);
  return {
    notebooks,
    cases: raw.cases as unknown as CaseRecord[],
    tasks: raw.tasks as unknown as CaseTask[],
    links: raw.caseLinks as unknown as CaseLink[],
    media: raw.caseMedia as unknown as CaseMedia[],
  };
}

/**
 * Before v2.3 links and images were kept in separate lists under the content.
 * They are now part of the content itself: append any that remain to their
 * case's content and remove the separate records, all in one transaction.
 * Returns the snapshot as it is afterwards.
 */
export async function migrateAttachmentsIntoContent(
  snap: WorkspaceSnapshot
): Promise<WorkspaceSnapshot> {
  if (snap.links.length === 0 && snap.media.length === 0) return snap;
  const byTime = (a: CaseLink | CaseMedia, b: CaseLink | CaseMedia) =>
    getTimestampMillis(a.createdAt) - getTimestampMillis(b.createdAt);
  const caseById = new Map(snap.cases.map((c) => [c.id, c]));
  const ops: BatchOp[] = [];
  const now = Date.now();
  const touched = new Map<string, CaseRecord>();
  const caseIds = new Set([...snap.links.map((l) => l.caseId), ...snap.media.map((m) => m.caseId)]);
  for (const caseId of caseIds) {
    const c = caseById.get(caseId);
    if (!c) continue; // orphans are simply removed below
    const links = snap.links.filter((l) => l.caseId === caseId).sort(byTime);
    const images = snap.media.filter((m) => m.caseId === caseId).sort(byTime);
    const next: CaseRecord = {
      ...c,
      content:
        contentToHtml(c.content) +
        attachmentsToHtml(
          links.map((l) => ({ label: l.label, url: l.url })),
          images.map((m) => ({ caption: m.caption, src: m.src }))
        ),
      updatedAt: now,
    };
    touched.set(caseId, next);
    ops.push(put(STORES.cases, next));
  }
  for (const l of snap.links) ops.push(del(STORES.caseLinks, l.id));
  for (const m of snap.media) ops.push(del(STORES.caseMedia, m.id));
  await storage.batch(ops);
  return {
    ...snap,
    cases: snap.cases.map((c) => touched.get(c.id) ?? c),
    links: [],
    media: [],
  };
}

/** Delete ops for every task / link / image that belongs to one of `caseIds`. */
function childDeleteOps(snap: WorkspaceSnapshot, caseIds: Set<string>): BatchOp[] {
  const ops: BatchOp[] = [];
  for (const t of snap.tasks) if (caseIds.has(t.caseId)) ops.push(del(STORES.tasks, t.id));
  for (const l of snap.links) if (caseIds.has(l.caseId)) ops.push(del(STORES.caseLinks, l.id));
  for (const m of snap.media) if (caseIds.has(m.caseId)) ops.push(del(STORES.caseMedia, m.id));
  return ops;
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
  const snap = await loadWorkspaceSnapshot();
  const affectedCases = snap.cases.filter((c) => c.notebookId === notebookId);
  const now = Date.now();
  const ops: BatchOp[] = [];
  const deletedCaseIds = new Set<string>();

  for (const c of affectedCases) {
    if (targetNotebookId === '__trash__') {
      if (c.status !== 'trashed') {
        ops.push(
          put(STORES.cases, {
            ...c,
            status: 'trashed',
            previousStatus: c.status === 'archived' ? 'archived' : 'pending',
            deletedAt: now,
            updatedAt: now,
          })
        );
      }
    } else if (targetNotebookId) {
      ops.push(put(STORES.cases, { ...c, notebookId: targetNotebookId, updatedAt: now }));
    } else {
      deletedCaseIds.add(c.id);
      ops.push(del(STORES.cases, c.id));
    }
  }
  ops.push(...childDeleteOps(snap, deletedCaseIds));
  ops.push(del(STORES.notebooks, notebookId));
  await storage.batch(ops);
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
): Promise<CaseRecord | null> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return null;
  const next: CaseRecord = {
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
  };
  await putRecord(STORES.cases, next);
  return next;
}

async function patchCase(caseId: string, patch: (c: CaseRecord) => CaseRecord | null) {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return;
  const next = patch(existing);
  if (next) await putRecord(STORES.cases, next);
}

export async function moveCaseToNotebook(caseId: string, notebookId: string): Promise<void> {
  await patchCase(caseId, (c) => ({ ...c, notebookId, updatedAt: Date.now() }));
}

export async function toggleCasePriority(caseId: string, priority: CasePriority): Promise<void> {
  await patchCase(caseId, (c) => ({ ...c, priority, updatedAt: Date.now() }));
}

export async function archiveCase(caseId: string): Promise<void> {
  const now = Date.now();
  await patchCase(caseId, (c) => ({ ...c, status: 'archived', archivedAt: now, updatedAt: now }));
}

export async function reopenCase(caseId: string): Promise<void> {
  await patchCase(caseId, (c) => ({
    ...c,
    status: 'pending',
    archivedAt: null,
    updatedAt: Date.now(),
  }));
}

export async function moveCaseToTrash(caseId: string): Promise<void> {
  const now = Date.now();
  await patchCase(caseId, (c) =>
    c.status === 'trashed'
      ? null
      : {
          ...c,
          status: 'trashed',
          previousStatus: c.status === 'archived' ? 'archived' : 'pending',
          deletedAt: now,
          updatedAt: now,
        }
  );
}

export async function restoreCaseFromTrash(caseId: string): Promise<void> {
  const snap = await loadWorkspaceSnapshot();
  const existing = snap.cases.find((c) => c.id === caseId);
  if (!existing || existing.status !== 'trashed') return;

  const ops: BatchOp[] = [];
  let targetNotebookId = existing.notebookId;
  if (!snap.notebooks.some((n) => n.id === targetNotebookId)) {
    if (snap.notebooks.length > 0) {
      targetNotebookId = snap.notebooks[0].id;
    } else {
      const now = Date.now();
      const fallbackNb: Notebook = {
        id: genId('nb'),
        ownerId: 'local',
        name: '預設記事本',
        description: '還原案件時自動建立的記事本',
        color: 'cobalt',
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
      };
      ops.push(put(STORES.notebooks, fallbackNb));
      targetNotebookId = fallbackNb.id;
    }
  }

  ops.push(
    put(STORES.cases, {
      ...existing,
      notebookId: targetNotebookId,
      status: existing.previousStatus === 'archived' ? 'archived' : 'pending',
      deletedAt: null,
      previousStatus: undefined,
      updatedAt: Date.now(),
    })
  );
  await storage.batch(ops);
}

export async function emptyTrashCascade(): Promise<number> {
  const snap = await loadWorkspaceSnapshot();
  const trashedIds = new Set(snap.cases.filter((c) => c.status === 'trashed').map((c) => c.id));
  if (trashedIds.size === 0) return 0;
  const ops: BatchOp[] = Array.from(trashedIds, (id) => del(STORES.cases, id));
  ops.push(...childDeleteOps(snap, trashedIds));
  await storage.batch(ops);
  return trashedIds.size;
}

export async function deleteCaseCascade(caseId: string): Promise<void> {
  const snap = await loadWorkspaceSnapshot();
  await storage.batch([del(STORES.cases, caseId), ...childDeleteOps(snap, new Set([caseId]))]);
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
  await putRecord(STORES.tasks, { ...existing, completed, updatedAt: Date.now() });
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
  await storage.batch([
    put(STORES.tasks, { ...recA, sortOrder: taskB.sortOrder, updatedAt: now }),
    put(STORES.tasks, { ...recB, sortOrder: taskA.sortOrder, updatedAt: now }),
  ]);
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
  await storage.batch([del(STORES.tasks, taskId)]);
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
  await storage.batch([del(STORES.caseLinks, linkId)]);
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
  await storage.batch([del(STORES.caseMedia, mediaId)]);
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

  await storage.batch([
    put(STORES.notebooks, nb1),
    put(STORES.notebooks, nb2),
    put(STORES.cases, c1),
    put(STORES.cases, c2),
    put(STORES.cases, c3),
    put(STORES.tasks, t1),
    put(STORES.tasks, t2),
    put(STORES.tasks, t3),
  ]);
}

export type DuplicateStrategy = 'skip' | 'overwrite' | 'copy';

export interface ImportOptions {
  /** 'original': keep each case in a notebook with its original name (created if missing). */
  target: { mode: 'original' } | { mode: 'notebook'; notebookId: string };
  /** Notebook for cases whose file does not name one (CSV / Markdown). */
  fallbackNotebookId: string | null;
  duplicateStrategy: DuplicateStrategy;
}

export interface ImportResult {
  importedCases: number;
  overwrittenCases: number;
  skippedCases: number;
  createdNotebooks: number;
}

/** Existing case that an imported case collides with: same id, else same case code. */
export function findDuplicateCase(
  spec: Pick<ImportedCaseSpec, 'sourceId' | 'caseCode'>,
  existingCases: CaseRecord[]
): CaseRecord | undefined {
  if (spec.sourceId) {
    const byId = existingCases.find((c) => c.id === spec.sourceId);
    if (byId) return byId;
  }
  const code = spec.caseCode.trim().toLowerCase();
  if (!code) return undefined;
  return existingCases.find((c) => c.caseCode.trim().toLowerCase() === code);
}

/**
 * Writes the cases of `bundle` (already filtered to what the user selected)
 * into the workspace in a single transaction.
 */
export async function importWorkspaceBundle(
  bundle: ParsedImportBundle,
  options: ImportOptions
): Promise<ImportResult> {
  const snap = await loadWorkspaceSnapshot();
  const now = Date.now();
  const ops: BatchOp[] = [];

  const usedCaseIds = new Set(snap.cases.map((c) => c.id));
  const nbNameToId = new Map<string, string>();
  for (const nb of snap.notebooks) {
    if (!nbNameToId.has(nb.name.trim())) nbNameToId.set(nb.name.trim(), nb.id);
  }
  let nextNbSort = snap.notebooks.reduce((m, n) => Math.max(m, n.sortOrder), 0) + 1;
  let createdNotebooks = 0;
  const nbSpecsByName = new Map(bundle.notebooks.map((n) => [n.name.trim(), n]));

  const ensureNotebook = (rawName: string): string => {
    const name = clampStr(rawName, SCHEMA_LIMITS.NOTEBOOK_NAME_MAX) || '匯入記事本';
    const found = nbNameToId.get(name);
    if (found) return found;
    const spec = nbSpecsByName.get(name);
    const nb: Notebook = {
      id: genId('nb'),
      ownerId: 'local',
      name,
      description: clampStr(spec?.description ?? '', SCHEMA_LIMITS.NOTEBOOK_DESC_MAX),
      color: spec?.color ?? 'cobalt',
      sortOrder: nextNbSort,
      createdAt: spec?.createdAt ?? now,
      updatedAt: now,
    };
    nextNbSort += 1;
    nbNameToId.set(name, nb.id);
    createdNotebooks += 1;
    ops.push(put(STORES.notebooks, nb));
    return nb.id;
  };

  let defaultNbId: string | null =
    options.target.mode === 'notebook'
      ? options.target.notebookId
      : options.fallbackNotebookId ?? snap.notebooks[0]?.id ?? null;

  if (options.target.mode === 'original') {
    // Notebooks chosen in the file are created even when empty.
    for (const spec of bundle.notebooks) ensureNotebook(spec.name);
  }

  let importedCases = 0;
  let overwrittenCases = 0;
  let skippedCases = 0;
  const handledExisting = new Set<string>();
  // Related-case links in the file refer to the file's ids: map them afterwards.
  const sourceToCaseId = new Map<string, string>();
  const importedRecords: { record: CaseRecord; relatedSourceIds: string[] }[] = [];

  for (const c of bundle.cases) {
    const dup = findDuplicateCase(c, snap.cases);
    if (dup && options.duplicateStrategy === 'skip') {
      if (c.sourceId) sourceToCaseId.set(c.sourceId, dup.id);
      skippedCases += 1;
      continue;
    }

    let targetNbId: string;
    if (options.target.mode === 'notebook') {
      targetNbId = options.target.notebookId;
    } else if (c.notebookName.trim()) {
      targetNbId = ensureNotebook(c.notebookName);
    } else {
      if (!defaultNbId) defaultNbId = ensureNotebook('預設記事本');
      targetNbId = defaultNbId;
    }

    let caseId: string;
    if (dup && options.duplicateStrategy === 'overwrite' && !handledExisting.has(dup.id)) {
      caseId = dup.id;
      handledExisting.add(dup.id);
      ops.push(...childDeleteOps(snap, new Set([dup.id])));
      overwrittenCases += 1;
    } else {
      caseId = c.sourceId && !usedCaseIds.has(c.sourceId) ? c.sourceId : genId('case');
      importedCases += 1;
    }
    usedCaseIds.add(caseId);
    if (c.sourceId) sourceToCaseId.set(c.sourceId, caseId);

    const status = c.status;
    const createdAt = c.createdAt ?? dup?.createdAt ?? now;
    const updatedAt = c.updatedAt ?? dup?.updatedAt ?? createdAt;
    const record: CaseRecord = {
      id: caseId,
      ownerId: 'local',
      notebookId: targetNbId,
      caseCode: clampStr(c.caseCode, SCHEMA_LIMITS.CASE_CODE_MAX) || 'IMP-001',
      title: clampStr(c.title, SCHEMA_LIMITS.CASE_TITLE_MAX),
      customerIssue: c.customerIssue.slice(0, SCHEMA_LIMITS.CUSTOMER_ISSUE_MAX),
      content: c.content.slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX),
      status,
      priority: c.priority,
      tags: c.tags
        .map((t) => clampStr(t, SCHEMA_LIMITS.CASE_TAG_LEN_MAX))
        .filter(Boolean)
        .slice(0, SCHEMA_LIMITS.CASE_TAGS_MAX),
      // Import keeps the case's own times. When the file has none (older CSV /
      // Markdown), a duplicate (overwrite or copy) keeps the existing case's times.
      createdAt: createdAt,
      updatedAt: updatedAt,
      archivedAt: status === 'archived' ? c.archivedAt ?? dup?.archivedAt ?? updatedAt : null,
      deletedAt: status === 'trashed' ? c.deletedAt ?? now : null,
      ...(c.pinned ? { pinned: true } : {}),
      ...(status === 'trashed'
        ? { previousStatus: c.previousStatus === 'archived' ? 'archived' : 'pending' }
        : {}),
    };
    ops.push(put(STORES.cases, record));
    importedRecords.push({ record, relatedSourceIds: c.relatedSourceIds ?? [] });

    c.tasks.forEach((t, idx) => {
      const task: CaseTask = {
        id: genId('task'),
        ownerId: 'local',
        caseId,
        title: clampStr(t.title, SCHEMA_LIMITS.TASK_TITLE_MAX),
        completed: t.completed,
        sortOrder: t.sortOrder ?? (idx + 1) * 10,
        createdAt: t.createdAt ?? now,
        updatedAt: t.updatedAt ?? now,
      };
      ops.push(put(STORES.tasks, task));
    });

    c.links.forEach((l) => {
      const link: CaseLink = {
        id: genId('link'),
        ownerId: 'local',
        caseId,
        label: clampStr(l.label, SCHEMA_LIMITS.LINK_LABEL_MAX) || l.url.slice(0, 60),
        url: l.url.slice(0, SCHEMA_LIMITS.LINK_URL_MAX),
        createdAt: l.createdAt ?? now,
        updatedAt: l.createdAt ?? now,
      };
      ops.push(put(STORES.caseLinks, link));
    });

    c.media.forEach((m) => {
      const media: CaseMedia = {
        id: genId('media'),
        ownerId: 'local',
        caseId,
        caption: clampStr(m.caption, SCHEMA_LIMITS.MEDIA_CAPTION_MAX),
        src: m.src.slice(0, SCHEMA_LIMITS.MEDIA_SRC_MAX),
        createdAt: m.createdAt ?? now,
        updatedAt: m.createdAt ?? now,
      };
      ops.push(put(STORES.caseMedia, media));
    });
  }

  for (const { record, relatedSourceIds } of importedRecords) {
    const related = relatedSourceIds
      .map((src) => sourceToCaseId.get(src) ?? (snap.cases.some((c) => c.id === src) ? src : null))
      .filter((id): id is string => Boolean(id) && id !== record.id);
    if (related.length > 0) record.relatedCaseIds = [...new Set(related)];
  }

  await storage.batch(ops);
  return { importedCases, overwrittenCases, skippedCases, createdNotebooks };
}

/* -------------------------------------------------------------------------- */
/* Related cases (相關案件)                                                    */
/* -------------------------------------------------------------------------- */
/** Ids related to `caseId` in either direction, existing cases only. */
export function relatedCaseIdsOf(caseId: string, cases: CaseRecord[]): string[] {
  const exists = new Set(cases.map((c) => c.id));
  const self = cases.find((c) => c.id === caseId);
  const ids = new Set<string>(self?.relatedCaseIds ?? []);
  for (const c of cases) {
    if (c.id !== caseId && c.relatedCaseIds?.includes(caseId)) ids.add(c.id);
  }
  ids.delete(caseId);
  return [...ids].filter((id) => exists.has(id));
}

/** Links two cases as related. Returns the updated record of `caseId`. */
export async function addRelatedCases(caseId: string, otherIds: string[]): Promise<CaseRecord | null> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return null;
  const current = existing.relatedCaseIds ?? [];
  const next = [...new Set([...current, ...otherIds.filter((id) => id !== caseId)])];
  if (next.length === current.length) return existing;
  const record: CaseRecord = { ...existing, relatedCaseIds: next };
  await putRecord(STORES.cases, record);
  return record;
}

/** Pins / unpins a case. Not an edit of the case, so updatedAt stays. */
export async function setCasePinned(caseId: string, pinned: boolean): Promise<CaseRecord | null> {
  const existing = await getRecord<CaseRecord>(STORES.cases, caseId);
  if (!existing) return null;
  const record: CaseRecord = { ...existing };
  if (pinned) record.pinned = true;
  else delete record.pinned;
  await putRecord(STORES.cases, record);
  return record;
}

/** Removes the link between two cases (whichever side it is stored on). */
export async function removeRelatedCase(caseId: string, otherId: string): Promise<CaseRecord[]> {
  const ops: BatchOp[] = [];
  const changed: CaseRecord[] = [];
  for (const [a, b] of [
    [caseId, otherId],
    [otherId, caseId],
  ]) {
    const rec = await getRecord<CaseRecord>(STORES.cases, a);
    if (rec?.relatedCaseIds?.includes(b)) {
      const next = { ...rec, relatedCaseIds: rec.relatedCaseIds.filter((id) => id !== b) };
      ops.push(put(STORES.cases, next));
      changed.push(next);
    }
  }
  if (ops.length > 0) await storage.batch(ops);
  return changed;
}
