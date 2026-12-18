import {
  SCHEMA_LIMITS,
  type CasePriority,
  type CaseStatus,
  type NotebookColor,
} from '../types';

export interface ImportedNotebookSpec {
  name: string;
  description: string;
  color: NotebookColor;
  sortOrder: number;
  createdAt?: number;
}

export interface ImportedTaskSpec {
  title: string;
  completed: boolean;
  sortOrder?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface ImportedLinkSpec {
  label: string;
  url: string;
  createdAt?: number;
}

export interface ImportedMediaSpec {
  caption: string;
  src: string;
  createdAt?: number;
}

export interface ImportedCaseSpec {
  /** Original case id (full-fidelity exports only). */
  sourceId?: string;
  createdAt?: number;
  updatedAt?: number;
  archivedAt?: number | null;
  deletedAt?: number | null;
  previousStatus?: 'pending' | 'archived';
  /** Original ids of related cases (full-fidelity exports only). */
  relatedSourceIds?: string[];
  pinned?: boolean;
  caseCode: string;
  title: string;
  customerIssue: string;
  notebookName: string;
  status: CaseStatus;
  priority: CasePriority;
  tags: string[];
  content: string;
  tasks: ImportedTaskSpec[];
  links: ImportedLinkSpec[];
  media: ImportedMediaSpec[];
}

export interface ParsedImportBundle {
  format: 'json' | 'csv' | 'md';
  notebooks: ImportedNotebookSpec[];
  cases: ImportedCaseSpec[];
}

function clamp(str: unknown, max: number): string {
  if (typeof str !== 'string') return '';
  return str.trim().slice(0, max);
}

function normalizeColor(c: unknown): NotebookColor {
  if (c === 'slate' || c === 'cobalt' || c === 'emerald' || c === 'amber' || c === 'rose') {
    return c;
  }
  return 'cobalt';
}

function normalizeStatus(s: unknown): CaseStatus {
  if (s === 'archived' || s === '已歸檔') return 'archived';
  if (s === 'trashed' || s === '回收桶' || s === '已刪除') return 'trashed';
  return 'pending';
}

function normalizePriority(p: unknown): CasePriority {
  if (p === 'high' || p === '重點處理') return 'high';
  return 'normal';
}

function sanitizeTags(raw: unknown): string[] {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === 'string'
    ? raw.split(/[,，\s]+/).map((t) => t.replace(/^#/, ''))
    : [];
  const unique: string[] = [];
  for (const item of arr) {
    const clean = clamp(String(item), SCHEMA_LIMITS.CASE_TAG_LEN_MAX).replace(/^#/, '');
    if (clean && !unique.includes(clean)) {
      unique.push(clean);
      if (unique.length >= SCHEMA_LIMITS.CASE_TAGS_MAX) break;
    }
  }
  return unique;
}

/**
 * Accepts epoch milliseconds, ISO strings and the "YYYY/MM/DD HH:mm" format
 * written by older CaseNote exports. Returns undefined when unknown.
 */
export function parseTimestamp(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  const m = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(s);
  if (m) {
    const d = new Date(
      Number(m[1]),
      Number(m[2]) - 1,
      Number(m[3]),
      Number(m[4] ?? 0),
      Number(m[5] ?? 0),
      Number(m[6] ?? 0)
    );
    return Number.isNaN(d.getTime()) ? undefined : d.getTime();
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : t;
}

function sanitizeId(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const s = raw.trim();
  return /^[A-Za-z0-9_-]{1,80}$/.test(s) ? s : undefined;
}

function sanitizeUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^https?:\/\/.+$/i.test(trimmed)) return null;
  return trimmed.slice(0, SCHEMA_LIMITS.LINK_URL_MAX);
}

export function parseImportFile(filename: string, text: string): ParsedImportBundle {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.json')) {
    return parseJsonImport(text);
  }
  if (lower.endsWith('.csv')) {
    return parseCsvImport(text);
  }
  if (lower.endsWith('.md') || lower.endsWith('.txt')) {
    return parseMarkdownImport(filename, text);
  }

  // Auto-detect fallback
  const trimmed = text.trim();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseJsonImport(text);
  }
  return parseMarkdownImport(filename, text);
}

function parseJsonImport(text: string): ParsedImportBundle {
  const parsed = JSON.parse(text) as {
    notebooks?: Array<Record<string, unknown>>;
    cases?: Array<Record<string, unknown>>;
  } | Array<Record<string, unknown>>;

  const rawNotebooks = !Array.isArray(parsed) && Array.isArray(parsed.notebooks)
    ? parsed.notebooks
    : [];
  const rawCases = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.cases)
    ? parsed.cases
    : [];

  const notebooks: ImportedNotebookSpec[] = rawNotebooks
    .map((n, idx) => ({
      name: clamp(n.name, SCHEMA_LIMITS.NOTEBOOK_NAME_MAX) || `匯入記事本 ${idx + 1}`,
      description: clamp(n.description, SCHEMA_LIMITS.NOTEBOOK_DESC_MAX),
      color: normalizeColor(n.color),
      sortOrder: typeof n.sortOrder === 'number' ? n.sortOrder : idx + 1,
      createdAt: parseTimestamp(n.createdAt),
    }))
    .filter((n) => n.name.length > 0);

  const cases: ImportedCaseSpec[] = rawCases.map((c, idx) => {
    const rawTasks = Array.isArray(c.tasks) ? (c.tasks as Array<Record<string, unknown>>) : [];
    const rawLinks = Array.isArray(c.links) ? (c.links as Array<Record<string, unknown>>) : [];
    const rawMedia = Array.isArray(c.media) ? (c.media as Array<Record<string, unknown>>) : [];

    const status = normalizeStatus(c.status);
    return {
      sourceId: sanitizeId(c.id),
      createdAt: parseTimestamp(c.createdAt),
      updatedAt: parseTimestamp(c.updatedAt),
      archivedAt: parseTimestamp(c.archivedAt) ?? null,
      deletedAt: parseTimestamp(c.deletedAt) ?? null,
      previousStatus: c.previousStatus === 'archived' ? 'archived' : 'pending',
      pinned: c.pinned === true,
      relatedSourceIds: Array.isArray(c.relatedCaseIds)
        ? (c.relatedCaseIds as unknown[])
            .map((r) => sanitizeId(r))
            .filter((r): r is string => Boolean(r))
        : [],
      caseCode: clamp(c.caseCode, SCHEMA_LIMITS.CASE_CODE_MAX) || `IMP-${idx + 1}`,
      title: clamp(c.title, SCHEMA_LIMITS.CASE_TITLE_MAX),
      customerIssue: clamp(c.customerIssue, SCHEMA_LIMITS.CUSTOMER_ISSUE_MAX),
      notebookName: clamp(c.notebook, SCHEMA_LIMITS.NOTEBOOK_NAME_MAX),
      status,
      priority: normalizePriority(c.priority),
      tags: sanitizeTags(c.tags),
      content: typeof c.content === 'string' ? c.content.slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX) : '',
      tasks: rawTasks
        .map((t) => ({
          title: clamp(t.title, SCHEMA_LIMITS.TASK_TITLE_MAX),
          completed: Boolean(t.completed),
          sortOrder: typeof t.sortOrder === 'number' ? t.sortOrder : undefined,
          createdAt: parseTimestamp(t.createdAt),
          updatedAt: parseTimestamp(t.updatedAt),
        }))
        .filter((t) => t.title.length > 0),
      links: rawLinks
        .map((l): ImportedLinkSpec | null => {
          const url = sanitizeUrl(l.url);
          if (!url) return null;
          return {
            label: clamp(l.label, SCHEMA_LIMITS.LINK_LABEL_MAX) || url.slice(0, 60),
            url,
            createdAt: parseTimestamp(l.createdAt),
          };
        })
        .filter((l): l is ImportedLinkSpec => l !== null),
      media: rawMedia
        .map((m): ImportedMediaSpec | null => {
          const src = typeof m.src === 'string' ? m.src.trim() : '';
          const validSrc =
            src.startsWith('data:image/') || /^https?:\/\/.+$/i.test(src);
          if (!validSrc || src.length > SCHEMA_LIMITS.MEDIA_SRC_MAX) return null;
          return {
            caption: clamp(m.caption, SCHEMA_LIMITS.MEDIA_CAPTION_MAX),
            src,
            createdAt: parseTimestamp(m.createdAt),
          };
        })
        .filter((m): m is ImportedMediaSpec => m !== null),
    };
  });

  return { format: 'json', notebooks, cases };
}

function parseCsvRows(input: string): string[][] {
  const clean = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (clean[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function parseCsvImport(text: string): ParsedImportBundle {
  const rows = parseCsvRows(text).filter((r) => r.some((cell) => cell.trim().length > 0));
  if (rows.length < 2) {
    return { format: 'csv', notebooks: [], cases: [] };
  }
  const headers = rows[0].map((h) => h.trim());
  const colIdx = (names: string[]) => headers.findIndex((h) => names.includes(h));

  const iCode = colIdx(['立案編號', 'caseCode', 'code']);
  const iTitle = colIdx(['主旨', 'title', 'subject']);
  const iIssue = colIdx(['客戶問題', 'customerIssue', 'issue']);
  const iNb = colIdx(['記事本', 'notebook']);
  const iStatus = colIdx(['處理狀態', 'status']);
  const iPriority = colIdx(['優先層級', 'priority']);
  const iTags = colIdx(['標籤', 'tags']);
  const iContent = colIdx(['處理內容', 'content', '備註']);
  const iCreated = colIdx(['立案時間', 'createdAt']);
  const iUpdated = colIdx(['最後更新', 'updatedAt']);

  const cases: ImportedCaseSpec[] = rows.slice(1).map((r, idx) => ({
    caseCode: clamp(iCode >= 0 ? r[iCode] : '', SCHEMA_LIMITS.CASE_CODE_MAX) || `CSV-${idx + 1}`,
    title: clamp(iTitle >= 0 ? r[iTitle] : '', SCHEMA_LIMITS.CASE_TITLE_MAX),
    customerIssue: clamp(iIssue >= 0 ? r[iIssue] : '', SCHEMA_LIMITS.CUSTOMER_ISSUE_MAX),
    notebookName: clamp(iNb >= 0 ? r[iNb] : '', SCHEMA_LIMITS.NOTEBOOK_NAME_MAX),
    status: normalizeStatus(iStatus >= 0 ? r[iStatus] : 'pending'),
    priority: normalizePriority(iPriority >= 0 ? r[iPriority] : 'normal'),
    tags: sanitizeTags(iTags >= 0 ? r[iTags] : ''),
    content: (iContent >= 0 ? r[iContent] ?? '' : '').slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX),
    createdAt: iCreated >= 0 ? parseTimestamp(r[iCreated]) : undefined,
    updatedAt: iUpdated >= 0 ? parseTimestamp(r[iUpdated]) : undefined,
    tasks: [],
    links: [],
    media: [],
  }));

  return { format: 'csv', notebooks: [], cases };
}

function parseMarkdownImport(filename: string, text: string): ParsedImportBundle {
  const blocks = text
    .split(/\n---\s*\n/)
    .map((b) => b.trim())
    .filter(Boolean);

  const cases: ImportedCaseSpec[] = blocks.map((block, idx) => {
    const lines = block.split(/\r?\n/);
    let caseCode = `MD-${idx + 1}`;
    let title = '';
    let notebookName = '';
    let status: CaseStatus = 'pending';
    let priority: CasePriority = 'normal';
    let tags: string[] = [];

    const firstHeadingIdx = lines.findIndex((l) => /^#\s+/.test(l));
    if (firstHeadingIdx >= 0) {
      const headingText = lines[firstHeadingIdx].replace(/^#\s+/, '').trim();
      const codeMatch = headingText.match(/^([A-Za-z0-9_-]{3,32})\s+(.+)$/);
      if (codeMatch) {
        caseCode = clamp(codeMatch[1], SCHEMA_LIMITS.CASE_CODE_MAX);
        title = clamp(codeMatch[2], SCHEMA_LIMITS.CASE_TITLE_MAX);
      } else {
        title = clamp(headingText === '（未填寫主旨）' ? '' : headingText, SCHEMA_LIMITS.CASE_TITLE_MAX);
      }
    } else if (blocks.length === 1) {
      title = clamp(filename.replace(/\.[^.]+$/, ''), SCHEMA_LIMITS.CASE_TITLE_MAX);
    }

    const nbMatch = block.match(/-\s*\*\*記事本\*\*[：:]\s*(.+)/);
    if (nbMatch) notebookName = clamp(nbMatch[1], SCHEMA_LIMITS.NOTEBOOK_NAME_MAX);

    const statusMatch = block.match(/-\s*\*\*處理狀態\*\*[：:]\s*(.+)/);
    if (statusMatch) status = normalizeStatus(statusMatch[1].trim());

    const prioMatch = block.match(/-\s*\*\*優先層級\*\*[：:]\s*(.+)/);
    if (prioMatch) priority = normalizePriority(prioMatch[1].trim());

    const tagsMatch = block.match(/-\s*\*\*標籤\*\*[：:]\s*(.+)/);
    if (tagsMatch && tagsMatch[1].trim() !== '無') {
      tags = sanitizeTags(tagsMatch[1]);
    }

    const createdMatch = block.match(/-\s*\*\*立案時間\*\*[：:]\s*(.+)/);
    const updatedMatch = block.match(/-\s*\*\*最後更新\*\*[：:]\s*(.+)/);
    const createdAt = createdMatch ? parseTimestamp(createdMatch[1]) : undefined;
    const updatedAt = updatedMatch ? parseTimestamp(updatedMatch[1]) : undefined;

    const extractSection = (heading: string): string => {
      const re = new RegExp(`###\\s*${heading}\\s*\\r?\\n([\\s\\S]*?)(?=\\n###\\s|$)`);
      const m = block.match(re);
      return m ? m[1].trim() : '';
    };

    const rawIssue = extractSection('客戶問題');
    const customerIssue = rawIssue === '（無）' ? '' : clamp(rawIssue, SCHEMA_LIMITS.CUSTOMER_ISSUE_MAX);

    const rawContent = extractSection('處理紀錄與內容');
    const content =
      rawContent === '（無內容紀錄）'
        ? ''
        : rawContent
        ? rawContent.slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX)
        : firstHeadingIdx < 0
        ? block.slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX)
        : !block.includes('### 處理紀錄與內容')
        ? lines
            .slice(firstHeadingIdx + 1)
            .join('\n')
            .trim()
            .slice(0, SCHEMA_LIMITS.CASE_CONTENT_MAX)
        : '';

    const rawTasks = extractSection('額外任務');
    const tasks: ImportedTaskSpec[] = rawTasks
      ? rawTasks
          .split(/\r?\n/)
          .map((l) => l.match(/^-\s*\[([ xX])\]\s*(.+)$/))
          .filter((m): m is RegExpMatchArray => m !== null)
          .map((m) => ({
            completed: m[1].toLowerCase() === 'x',
            title: clamp(m[2], SCHEMA_LIMITS.TASK_TITLE_MAX),
          }))
          .filter((t) => t.title.length > 0)
      : [];

    const rawLinks = extractSection('相關連結');
    const links: ImportedLinkSpec[] = rawLinks
      ? rawLinks
          .split(/\r?\n/)
          .map((l) => l.match(/^-\s*\[([^\]]+)\]\((https?:\/\/[^)]+)\)/))
          .filter((m): m is RegExpMatchArray => m !== null)
          .map((m) => ({
            label: clamp(m[1], SCHEMA_LIMITS.LINK_LABEL_MAX),
            url: m[2].slice(0, SCHEMA_LIMITS.LINK_URL_MAX),
          }))
      : [];

    return {
      caseCode,
      title,
      customerIssue,
      notebookName,
      status,
      priority,
      tags,
      content,
      createdAt,
      updatedAt,
      tasks,
      links,
      media: [],
    };
  });

  return { format: 'md', notebooks: [], cases };
}
