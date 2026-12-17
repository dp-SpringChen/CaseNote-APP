import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileText,
  FolderInput,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CaseLink,
  CaseMedia,
  CaseRecord,
  CaseTask,
  Notebook,
  NotebookColor,
} from '../types';
import { SCHEMA_LIMITS } from '../types';
import {
  buildCaseCsv,
  buildCaseJson,
  buildCaseMarkdown,
  downloadTextFile,
  safeFileName,
} from '../utils/exportCases';
import { APP_VERSION } from '../version';

const NOTEBOOK_COLORS: { id: NotebookColor; label: string; dot: string }[] = [
  { id: 'cobalt', label: '深海藍', dot: 'bg-blue-600' },
  { id: 'emerald', label: '森翠綠', dot: 'bg-emerald-600' },
  { id: 'amber', label: '琥珀金', dot: 'bg-amber-600' },
  { id: 'rose', label: '珊瑚紅', dot: 'bg-rose-600' },
  { id: 'slate', label: '岩灰', dot: 'bg-slate-600' },
];

/* -------------------------------------------------------------------------- */
/* Notebook Create / Edit Modal                                               */
/* -------------------------------------------------------------------------- */
interface NotebookModalProps {
  open: boolean;
  initial?: Notebook | null;
  onClose: () => void;
  onSave: (data: { name: string; description: string; color: NotebookColor }) => Promise<void>;
}

export function NotebookModal({ open, initial, onClose, onSave }: NotebookModalProps) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState<NotebookColor>('cobalt');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setName(initial?.name ?? '');
      setDescription(initial?.description ?? '');
      setColor(initial?.color ?? 'cobalt');
    }
  }, [open, initial]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave({ name: name.trim(), description: description.trim(), color });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div className="w-full max-w-md cn-surface border cn-border rounded-xl shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b cn-border">
          <h2 className="text-base font-semibold cn-text">
            {initial ? '編輯記事本' : '新增記事本'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md cn-text-muted hover:cn-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold cn-text-secondary mb-1.5">
              記事本名稱
            </label>
            <input
              type="text"
              required
              autoFocus
              maxLength={SCHEMA_LIMITS.NOTEBOOK_NAME_MAX}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：客戶客訴追蹤、採購案件"
              className="w-full px-3 py-2 text-sm cn-surface-alt cn-text border cn-border rounded-lg focus:outline-none focus:cn-surface"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold cn-text-secondary mb-1.5">
              簡短說明（選填）
            </label>
            <input
              type="text"
              maxLength={SCHEMA_LIMITS.NOTEBOOK_DESC_MAX}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="備註此記事本的用途"
              className="w-full px-3 py-2 text-sm cn-surface-alt cn-text border cn-border rounded-lg focus:outline-none focus:cn-surface"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold cn-text-secondary mb-2">
              識別色標
            </label>
            <div className="flex items-center gap-2.5 flex-wrap">
              {NOTEBOOK_COLORS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setColor(c.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                    color === c.id
                      ? 'cn-accent-soft border-current'
                      : 'cn-border cn-surface cn-text-secondary hover:opacity-90'
                  }`}
                >
                  <span className={`w-2.5 h-2.5 rounded-xs ${c.dot}`} />
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium cn-text-secondary hover:cn-text rounded-lg transition-colors cursor-pointer"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="px-4 py-2 text-xs font-semibold text-white cn-accent-bg disabled:opacity-50 rounded-lg transition-colors cursor-pointer"
            >
              {saving ? '儲存中...' : initial ? '儲存變更' : '建立記事本'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Delete Notebook Modal                                                      */
/* -------------------------------------------------------------------------- */
interface DeleteNotebookModalProps {
  notebook: Notebook | null;
  otherNotebooks: Notebook[];
  caseCount: number;
  onClose: () => void;
  onConfirm: (targetNotebookId: string | null) => Promise<void>;
}

export function DeleteNotebookModal({
  notebook,
  otherNotebooks,
  caseCount,
  onClose,
  onConfirm,
}: DeleteNotebookModalProps) {
  const [targetId, setTargetId] = useState<string>('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (notebook) {
      setTargetId(otherNotebooks[0]?.id ?? '__trash__');
    }
  }, [notebook, otherNotebooks]);

  if (!notebook) return null;

  const handleConfirm = async () => {
    setDeleting(true);
    try {
      await onConfirm(targetId || null);
      onClose();
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div className="w-full max-w-md cn-surface border cn-border rounded-xl shadow-lg p-5">
        <h2 className="text-base font-semibold cn-text mb-2">
          刪除記事本「{notebook.name}」
        </h2>
        <p className="text-sm cn-text-secondary mb-4 leading-relaxed">
          {caseCount > 0
            ? `此記事本內尚有 ${caseCount} 筆案件。請選擇要將案件搬移至其他記事本、移至回收桶，或永久刪除。`
            : '確定要刪除此空的記事本嗎？此動作無法復原。'}
        </p>

        {caseCount > 0 && (
          <div className="mb-5">
            <label className="block text-xs font-semibold cn-text-secondary mb-1.5">
              案件處理方式
            </label>
            <select
              value={targetId}
              onChange={(e) => setTargetId(e.target.value)}
              className="w-full px-3 py-2 text-sm border cn-border rounded-lg cn-surface-alt cn-text focus:outline-none"
            >
              {otherNotebooks.map((nb) => (
                <option key={nb.id} value={nb.id}>
                  將案件搬移至「{nb.name}」
                </option>
              ))}
              <option value="__trash__">將案件移至回收桶（可反悔還原）</option>
              <option value="">永久刪除記事本內所有案件（無法復原）</option>
            </select>
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium cn-text-secondary hover:cn-text rounded-lg cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={deleting}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {deleting ? '處理中...' : '確認刪除'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Move Task To Another Case Modal                                            */
/* -------------------------------------------------------------------------- */
interface MoveTaskModalProps {
  task: CaseTask | null;
  cases: CaseRecord[];
  notebooks: Notebook[];
  onClose: () => void;
  onMove: (targetCaseId: string) => Promise<void>;
}

export function MoveTaskModal({
  task,
  cases,
  notebooks,
  onClose,
  onMove,
}: MoveTaskModalProps) {
  const [targetCaseId, setTargetCaseId] = useState('');
  const [moving, setMoving] = useState(false);

  const availableCases = cases.filter((c) => c.id !== task?.caseId && c.status !== 'trashed');
  const nbMap = new Map(notebooks.map((n) => [n.id, n.name]));

  useEffect(() => {
    if (task) {
      setTargetCaseId(availableCases[0]?.id ?? '');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [task]);

  if (!task) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetCaseId) return;
    setMoving(true);
    try {
      await onMove(targetCaseId);
      onClose();
    } finally {
      setMoving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div className="w-full max-w-md cn-surface border cn-border rounded-xl shadow-lg p-5">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold cn-text flex items-center gap-2">
            <FolderInput className="w-4 h-4 cn-accent-text" />
            搬移任務至其他案件
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded cn-text-muted hover:cn-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs cn-text-muted mb-3 truncate">
          任務內容：<span className="cn-text font-medium">{task.title}</span>
        </p>

        {availableCases.length > 0 ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold cn-text-secondary mb-1.5">
                選擇目標立案案件
              </label>
              <select
                value={targetCaseId}
                onChange={(e) => setTargetCaseId(e.target.value)}
                className="w-full px-3 py-2 text-sm border cn-border rounded-lg cn-surface-alt cn-text focus:outline-none"
              >
                {availableCases.map((c) => (
                  <option key={c.id} value={c.id}>
                    [{nbMap.get(c.notebookId) ?? '未分類'}] {c.caseCode} - {c.title}
                    {c.status === 'archived' ? ' (已歸檔)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium cn-text-secondary hover:cn-text rounded-lg cursor-pointer"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={moving || !targetCaseId}
                className="px-4 py-2 text-xs font-semibold text-white cn-accent-bg disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {moving ? '搬移中...' : '確認搬移'}
              </button>
            </div>
          </form>
        ) : (
          <div className="text-sm cn-text-muted py-2">
            目前沒有其他立案案件可供搬移。請先新增另一筆案件。
          </div>
        )}
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Export Modal                                                               */
/* -------------------------------------------------------------------------- */
type ExportScope = 'current' | 'notebooks' | 'filtered' | 'all';
type ExportFormat = 'json' | 'md' | 'csv';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  selectedCase: CaseRecord | null;
  filteredCases: CaseRecord[];
  /** Every case in the workspace, including trashed ones. */
  allCases: CaseRecord[];
  notebooks: Notebook[];
  tasksByCase: Record<string, CaseTask[]>;
  linksByCase: Record<string, CaseLink[]>;
  mediaByCase?: Record<string, CaseMedia[]>;
  /** Notebook currently selected in the sidebar, pre-ticked in "notebooks" scope. */
  activeNotebookId?: string | null;
}

export function ExportModal({
  open,
  onClose,
  selectedCase,
  filteredCases,
  allCases,
  notebooks,
  tasksByCase,
  linksByCase,
  mediaByCase,
  activeNotebookId,
}: ExportModalProps) {
  const [scope, setScope] = useState<ExportScope>('all');
  const [format, setFormat] = useState<ExportFormat>('json');
  const [includeTrash, setIncludeTrash] = useState(false);
  const [pickedNbIds, setPickedNbIds] = useState<Set<string>>(new Set());
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setScope(selectedCase ? 'current' : activeNotebookId ? 'notebooks' : 'all');
      setPickedNbIds(new Set(activeNotebookId ? [activeNotebookId] : []));
      setCopied(false);
    }
  }, [open, selectedCase, activeNotebookId]);

  if (!open) return null;

  const visible = (c: CaseRecord) => includeTrash || c.status !== 'trashed';
  const countInNotebook = (nbId: string) =>
    allCases.filter((c) => c.notebookId === nbId && visible(c)).length;

  const targetCases =
    scope === 'current' && selectedCase
      ? [selectedCase]
      : scope === 'notebooks'
      ? allCases.filter((c) => pickedNbIds.has(c.notebookId) && visible(c))
      : scope === 'filtered'
      ? filteredCases
      : allCases.filter(visible);

  const pickedNotebooks = notebooks.filter((n) => pickedNbIds.has(n.id));
  const canExport =
    scope === 'notebooks' ? pickedNotebooks.length > 0 : targetCases.length > 0;

  const generateOutput = () => {
    if (format === 'md') {
      return buildCaseMarkdown(targetCases, notebooks, tasksByCase, linksByCase);
    }
    if (format === 'csv') {
      return buildCaseCsv(targetCases, notebooks, tasksByCase);
    }
    return buildCaseJson(targetCases, notebooks, tasksByCase, linksByCase, mediaByCase, {
      scope,
      appVersion: APP_VERSION,
      includeNotebookIds:
        scope === 'notebooks'
          ? pickedNotebooks.map((n) => n.id)
          : scope === 'all'
          ? notebooks.map((n) => n.id)
          : [],
    });
  };

  const fileBaseName = () => {
    const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    if (scope === 'current' && selectedCase) {
      return safeFileName(`${selectedCase.caseCode}_${selectedCase.title}`.slice(0, 60)) + `_${date}`;
    }
    if (scope === 'notebooks') {
      return pickedNotebooks.length === 1
        ? `記事本_${safeFileName(pickedNotebooks[0].name)}_${date}`
        : `記事本${pickedNotebooks.length}個_${date}`;
    }
    if (scope === 'filtered') return `CaseNote_篩選結果_${date}`;
    return `CaseNote_全部_${date}`;
  };

  const handleDownload = () => {
    const content = generateOutput();
    const mime =
      format === 'md'
        ? 'text/markdown;charset=utf-8'
        : format === 'csv'
        ? 'text/csv;charset=utf-8'
        : 'application/json;charset=utf-8';
    downloadTextFile(`${fileBaseName()}.${format}`, content, mime);
  };

  const handleCopy = async () => {
    await navigator.clipboard.writeText(generateOutput());
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const togglePicked = (id: string) => {
    setPickedNbIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const scopeRow = (id: ExportScope, label: string, count: number | null, disabled = false) => (
    <label
      className={`flex items-center justify-between px-3 py-2 border cn-border cn-surface-alt rounded-lg ${
        disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer hover:opacity-90'
      }`}
    >
      <span className="flex items-center gap-2 text-sm cn-text">
        <input
          type="radio"
          name="exportScope"
          disabled={disabled}
          checked={scope === id}
          onChange={() => setScope(id)}
        />
        {label}
      </span>
      {count !== null && (
        <span className="font-mono tabular-nums text-xs cn-text-muted">{count}</span>
      )}
    </label>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div className="w-full max-w-lg cn-surface border cn-border rounded-xl shadow-lg overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b cn-border">
          <h2 className="text-base font-semibold cn-text flex items-center gap-2">
            <FileText className="w-4 h-4 cn-accent-text" />
            匯出案件紀錄
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md cn-text-muted hover:cn-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          <div>
            <label className="block text-xs font-semibold cn-text-secondary mb-2">匯出範圍</label>
            <div className="space-y-2">
              {scopeRow(
                'current',
                selectedCase ? `單一案件：${selectedCase.caseCode}` : '單一案件（請先開啟一筆案件）',
                selectedCase ? 1 : null,
                !selectedCase
              )}
              {scopeRow('notebooks', '指定記事本（可複選）', null)}
              {scope === 'notebooks' && (
                <div className="ml-6 p-2.5 border cn-border rounded-lg cn-surface space-y-1.5">
                  <div className="flex items-center gap-3 text-[11px] pb-1 border-b cn-border">
                    <button
                      type="button"
                      className="cn-accent-text hover:underline cursor-pointer"
                      onClick={() => setPickedNbIds(new Set(notebooks.map((n) => n.id)))}
                    >
                      全選
                    </button>
                    <button
                      type="button"
                      className="cn-text-muted hover:underline cursor-pointer"
                      onClick={() => setPickedNbIds(new Set())}
                    >
                      全不選
                    </button>
                    <span className="ml-auto cn-text-muted">已選 {pickedNotebooks.length} 個</span>
                  </div>
                  <div className="max-h-40 overflow-y-auto space-y-1">
                    {notebooks.length === 0 && (
                      <p className="text-xs cn-text-muted">尚未建立記事本</p>
                    )}
                    {notebooks.map((nb) => (
                      <label
                        key={nb.id}
                        className="flex items-center justify-between gap-2 text-xs cn-text cursor-pointer"
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={pickedNbIds.has(nb.id)}
                            onChange={() => togglePicked(nb.id)}
                          />
                          <span className="truncate">{nb.name}</span>
                        </span>
                        <span className="font-mono tabular-nums cn-text-muted">
                          {countInNotebook(nb.id)}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
              {scopeRow('filtered', '目前列表中顯示的案件', filteredCases.length)}
              {scopeRow(
                'all',
                '全部（所有記事本與案件）',
                allCases.filter(visible).length
              )}
            </div>
            {(scope === 'notebooks' || scope === 'all') && (
              <label className="flex items-center gap-2 mt-2 text-xs cn-text-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeTrash}
                  onChange={(e) => setIncludeTrash(e.target.checked)}
                />
                一併匯出回收桶中的案件
              </label>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold cn-text-secondary mb-2">檔案格式</label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'json' as const, label: '完整資料', ext: '.json・可匯回' },
                { id: 'md' as const, label: 'Markdown', ext: '.md・閱讀用' },
                { id: 'csv' as const, label: 'Excel 表格', ext: '.csv・閱讀用' },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFormat(item.id)}
                  className={`px-3 py-2 rounded-lg border text-left transition-colors cursor-pointer ${
                    format === item.id
                      ? 'cn-accent-soft border-current'
                      : 'cn-border cn-surface cn-text hover:opacity-90'
                  }`}
                >
                  <div className="text-xs font-semibold">{item.label}</div>
                  <div className="text-[11px] font-mono cn-text-muted">{item.ext}</div>
                </button>
              ))}
            </div>
            <p className="text-[11px] cn-text-muted mt-2 leading-relaxed">
              {format === 'json'
                ? '包含記事本、任務、連結、附圖與所有時間紀錄，可在另一台電腦用「匯入」完整還原。'
                : '方便閱讀或貼到其他文件；不含附圖，匯回時任務／連結以外的細節可能遺失。'}
            </p>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2">
            <button
              type="button"
              onClick={handleCopy}
              disabled={!canExport}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium cn-text-secondary cn-surface-alt border cn-border hover:opacity-90 disabled:opacity-50 rounded-lg cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  已複製內容
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  複製文字
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleDownload}
              disabled={!canExport}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white cn-accent-bg disabled:opacity-50 rounded-lg cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              匯出檔案（{targetCases.length} 筆案件）
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Confirm Case Delete Modal                                                  */
/* -------------------------------------------------------------------------- */
interface ConfirmDeleteModalProps {
  open: boolean;
  title: string;
  description: string;
  warningNote?: string;
  confirmLabel?: string;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

export function ConfirmDeleteModal({
  open,
  title,
  description,
  warningNote,
  confirmLabel = '確認刪除',
  onClose,
  onConfirm,
}: ConfirmDeleteModalProps) {
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  const handleConfirm = async () => {
    setLoading(true);
    try {
      await onConfirm();
      onClose();
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div className="w-full max-w-md cn-surface border cn-border rounded-xl shadow-lg p-5">
        <div className="flex items-start gap-3 mb-2">
          <span className="p-2 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 shrink-0">
            <AlertTriangle className="w-4 h-4" />
          </span>
          <div>
            <h2 className="text-base font-semibold cn-text">{title}</h2>
            <p className="text-sm cn-text-secondary mt-1.5 leading-relaxed">{description}</p>
          </div>
        </div>

        {warningNote && (
          <div className="mt-3 mb-4 px-3 py-2.5 rounded-lg bg-red-50 border border-red-200 dark:bg-red-950/40 dark:border-red-800 text-xs font-semibold text-red-700 dark:text-red-300 leading-relaxed">
            {warningNote}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 mt-5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium cn-text-secondary hover:cn-text rounded-lg cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {loading ? '刪除中...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Image Lightbox Modal                                                       */
/* -------------------------------------------------------------------------- */
interface ImageLightboxModalProps {
  media: CaseMedia | null;
  onClose: () => void;
  onUpdateCaption: (mediaId: string, caption: string) => Promise<void>;
  onDelete: (mediaId: string) => Promise<void>;
}

export function ImageLightboxModal({
  media,
  onClose,
  onUpdateCaption,
  onDelete,
}: ImageLightboxModalProps) {
  const [caption, setCaption] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (media) {
      setCaption(media.caption);
    }
  }, [media]);

  if (!media) return null;

  const handleSaveCaption = async () => {
    setSaving(true);
    try {
      await onUpdateCaption(media.id, caption);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80"
      onClick={onClose}
    >
      <div
        className="max-w-3xl w-full cn-surface border cn-border rounded-xl overflow-hidden shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b cn-border">
          <span className="text-sm font-semibold cn-text">附圖檢視</span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded cn-text-muted hover:cn-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-slate-950 flex items-center justify-center max-h-[65vh] overflow-hidden p-4">
          <img
            src={media.src}
            alt={media.caption || '案件附圖'}
            referrerPolicy="no-referrer"
            className="max-h-[60vh] max-w-full object-contain rounded"
          />
        </div>

        <div className="p-4 flex flex-wrap items-center justify-between gap-3 border-t cn-border">
          <div className="flex-1 min-w-[200px] flex items-center gap-2">
            <input
              type="text"
              value={caption}
              maxLength={SCHEMA_LIMITS.MEDIA_CAPTION_MAX}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="輸入圖片備註說明..."
              className="flex-1 px-3 py-1.5 text-sm cn-surface-alt cn-text border cn-border rounded-lg focus:outline-none"
            />
            <button
              type="button"
              onClick={handleSaveCaption}
              disabled={saving}
              className="px-3 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer whitespace-nowrap"
            >
              {saving ? '儲存中' : '更新說明'}
            </button>
          </div>
          <button
            type="button"
            onClick={async () => {
              await onDelete(media.id);
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-500/10 rounded-lg cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            刪除圖片
          </button>
        </div>
      </div>
    </div>
  );
}
