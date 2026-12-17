import { contentToMarkdown, contentToPlainText } from './richContent';
import type {
  CaseLink,
  CaseMedia,
  CaseRecord,
  CaseTask,
  LocalTimestamp,
  Notebook,
} from '../types';

export function getTimestampMillis(ts: LocalTimestamp | undefined): number {
  if (ts === null || ts === undefined) return 0;
  if (typeof ts === 'number') return ts;
  return ts.toMillis();
}

function toDateObj(ts: LocalTimestamp | undefined): Date | null {
  if (ts === null || ts === undefined) return null;
  if (typeof ts === 'number') return new Date(ts);
  return ts.toDate();
}

export function formatTimestamp(ts: LocalTimestamp | undefined): string {
  const d = toDateObj(ts);
  if (!d || Number.isNaN(d.getTime())) return '—';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const h = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${y}/${m}/${day} ${h}:${min}`;
}

export function formatShortDate(ts: LocalTimestamp | undefined): string {
  const d = toDateObj(ts);
  if (!d || Number.isNaN(d.getTime())) return '—';
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${m}/${day}`;
}

export function buildCaseMarkdown(
  cases: CaseRecord[],
  notebooks: Notebook[],
  tasksByCase: Record<string, CaseTask[]>,
  linksByCase: Record<string, CaseLink[]>
): string {
  const nbMap = new Map(notebooks.map((n) => [n.id, n.name]));
  return cases
    .map((c) => {
      const nbName = nbMap.get(c.notebookId) ?? '未分類記事本';
      const statusText =
        c.status === 'archived' ? '已歸檔' : c.status === 'trashed' ? '回收桶' : '未處理';
      const priorityText = c.priority === 'high' ? '重點處理' : '一般處理';
      const tagsText = c.tags.length > 0 ? c.tags.map((t) => `#${t}`).join(' ') : '無';
      const tasks = tasksByCase[c.id] ?? [];
      const links = linksByCase[c.id] ?? [];

      const taskSection =
        tasks.length > 0
          ? `\n### 額外任務\n${tasks
              .map((t) => `- [${t.completed ? 'x' : ' '}] ${t.title}`)
              .join('\n')}\n`
          : '';

      const linkSection =
        links.length > 0
          ? `\n### 相關連結\n${links.map((l) => `- [${l.label}](${l.url})`).join('\n')}\n`
          : '';

      return `# ${c.caseCode} ${c.title || '（未填寫主旨）'}

- **記事本**：${nbName}
- **處理狀態**：${statusText}
- **優先層級**：${priorityText}
- **標籤**：${tagsText}
- **立案時間**：${formatTimestamp(c.createdAt)}
- **最後更新**：${formatTimestamp(c.updatedAt)}

### 客戶問題
${(c.customerIssue ?? '').trim() || '（無）'}

### 處理紀錄與內容
${contentToMarkdown(c.content).trim() || '（無內容紀錄）'}
${taskSection}${linkSection}
---
`;
    })
    .join('\n');
}

export function buildCaseCsv(
  cases: CaseRecord[],
  notebooks: Notebook[],
  tasksByCase: Record<string, CaseTask[]>
): string {
  const nbMap = new Map(notebooks.map((n) => [n.id, n.name]));
  const escape = (val: string) => `"${val.replace(/"/g, '""')}"`;

  const headers = [
    '立案編號',
    '主旨',
    '客戶問題',
    '記事本',
    '處理狀態',
    '優先層級',
    '標籤',
    '任務進度',
    '處理內容',
    '立案時間',
    '最後更新',
  ];

  const rows = cases.map((c) => {
    const tasks = tasksByCase[c.id] ?? [];
    const done = tasks.filter((t) => t.completed).length;
    return [
      escape(c.caseCode),
      escape(c.title),
      escape(c.customerIssue ?? ''),
      escape(nbMap.get(c.notebookId) ?? ''),
      escape(
        c.status === 'archived' ? '已歸檔' : c.status === 'trashed' ? '回收桶' : '未處理'
      ),
      escape(c.priority === 'high' ? '重點處理' : '一般處理'),
      escape(c.tags.join(', ')),
      escape(tasks.length > 0 ? `${done}/${tasks.length}` : '0/0'),
      escape(contentToPlainText(c.content)),
      escape(formatTimestamp(c.createdAt)),
      escape(formatTimestamp(c.updatedAt)),
    ].join(',');
  });

  // Prefix UTF-8 BOM for clean Traditional Chinese display in Excel
  return '\uFEFF' + [headers.map(escape).join(','), ...rows].join('\r\n');
}

export const EXPORT_FORMAT_ID = 'casenote-export';
export const EXPORT_SCHEMA_VERSION = 3;

function tsOrNull(ts: LocalTimestamp | undefined): number | null {
  const ms = getTimestampMillis(ts);
  return ms > 0 ? ms : null;
}

/**
 * Full-fidelity export (schema v3): keeps ids, timestamps, task order and
 * images so that importing it restores the cases exactly. Still readable by
 * older importers (same field names as v2, extra fields are ignored).
 */
export function buildCaseJson(
  cases: CaseRecord[],
  notebooks: Notebook[],
  tasksByCase: Record<string, CaseTask[]>,
  linksByCase: Record<string, CaseLink[]>,
  mediaByCase?: Record<string, CaseMedia[]>,
  extra?: { scope?: string; includeNotebookIds?: string[]; appVersion?: string }
): string {
  const nbMap = new Map(notebooks.map((n) => [n.id, n]));
  const nbIds = new Set<string>(extra?.includeNotebookIds ?? []);
  for (const c of cases) nbIds.add(c.notebookId);
  const exportedNotebooks = notebooks.filter((n) => nbIds.has(n.id));

  const payload = {
    format: EXPORT_FORMAT_ID,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    appVersion: extra?.appVersion,
    exportedAt: new Date().toISOString(),
    scope: extra?.scope,
    totalCases: cases.length,
    notebooks: exportedNotebooks.map((n) => ({
      id: n.id,
      name: n.name,
      description: n.description,
      color: n.color,
      sortOrder: n.sortOrder,
      createdAt: tsOrNull(n.createdAt),
      updatedAt: tsOrNull(n.updatedAt),
    })),
    cases: cases.map((c) => ({
      id: c.id,
      caseCode: c.caseCode,
      title: c.title,
      customerIssue: c.customerIssue ?? '',
      notebook: nbMap.get(c.notebookId)?.name ?? '',
      notebookId: c.notebookId,
      status: c.status,
      previousStatus: c.previousStatus,
      relatedCaseIds: c.relatedCaseIds ?? [],
      pinned: c.pinned === true,
      priority: c.priority,
      tags: c.tags,
      content: c.content,
      createdAt: tsOrNull(c.createdAt),
      updatedAt: tsOrNull(c.updatedAt),
      archivedAt: tsOrNull(c.archivedAt),
      deletedAt: tsOrNull(c.deletedAt),
      tasks: [...(tasksByCase[c.id] ?? [])]
        .sort((a, b) => a.sortOrder - b.sortOrder)
        .map((t) => ({
          title: t.title,
          completed: t.completed,
          sortOrder: t.sortOrder,
          createdAt: tsOrNull(t.createdAt),
          updatedAt: tsOrNull(t.updatedAt),
        })),
      links: (linksByCase[c.id] ?? []).map((l) => ({
        label: l.label,
        url: l.url,
        createdAt: tsOrNull(l.createdAt),
      })),
      media: (mediaByCase?.[c.id] ?? []).map((m) => ({
        caption: m.caption,
        src: m.src,
        createdAt: tsOrNull(m.createdAt),
      })),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

/** Makes a string safe to use as a Windows file name. */
export function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|\r\n\t]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'casenote';
}

export function downloadBlobFile(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  downloadBlobFile(filename, new Blob([content], { type: mimeType }));
}
