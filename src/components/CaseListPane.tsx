import {
  Archive,
  CheckCircle2,
  FilePlus2,
  Flame,
  FolderInput,
  RotateCcw,
  Sparkles,
  Trash2,
  Pin,
} from 'lucide-react';
import { SORT_MODE_LABEL, type CaseRecord, type CaseTask, type Notebook, type SortMode, type ViewMode } from '../types';
import { formatShortDate } from '../utils/exportCases';
import { contentToPlainText } from '../utils/richContent';
import { Highlight } from './Highlight';

/** A short piece of the case text around the first search match. */
function matchSnippet(c: CaseRecord, query: string): string | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  for (const text of [c.customerIssue ?? '', contentToPlainText(c.content)]) {
    const flat = text.replace(/\s+/g, ' ');
    const at = flat.toLowerCase().indexOf(q);
    if (at === -1) continue;
    const start = Math.max(0, at - 20);
    return `${start > 0 ? '…' : ''}${flat.slice(start, at + q.length + 60)}`;
  }
  return null;
}

interface CaseListPaneProps {
  cases: CaseRecord[];
  notebooks: Notebook[];
  tasksByCase: Record<string, CaseTask[]>;
  selectedCaseId: string | null;
  onSelectCase: (id: string) => void;
  sortMode: SortMode;
  onChangeSortMode: (mode: SortMode) => void;
  viewMode: ViewMode;
  selectedNotebookName: string;
  selectedTag: string | null;
  searchQuery: string;
  onCreateCase: () => void;
  onSeedStarter?: () => void;
  seeding?: boolean;
  totalCasesInWorkspace: number;
  onQuickTogglePriority: (c: CaseRecord) => void;
  onQuickArchiveToggle: (c: CaseRecord) => void;
  onQuickMoveNotebook: (c: CaseRecord, notebookId: string) => void;
  onQuickDeleteCase: (c: CaseRecord) => void;
  onQuickRestoreCase: (c: CaseRecord) => void;
  onEmptyTrash: () => void;
}

const VIEW_TITLES: Record<ViewMode, string> = {
  pending: '未處理案件',
  priority: '重點處理案件',
  archived: '已歸檔案件',
  all: '全部案件',
  trash: '回收桶',
};

export function CaseListPane({
  cases,
  notebooks,
  tasksByCase,
  selectedCaseId,
  onSelectCase,
  sortMode,
  onChangeSortMode,
  viewMode,
  selectedNotebookName,
  selectedTag,
  searchQuery,
  onCreateCase,
  onSeedStarter,
  seeding,
  totalCasesInWorkspace,
  onQuickTogglePriority,
  onQuickArchiveToggle,
  onQuickMoveNotebook,
  onQuickDeleteCase,
  onQuickRestoreCase,
  onEmptyTrash,
}: CaseListPaneProps) {
  const nbMap = new Map(notebooks.map((n) => [n.id, n]));
  const isTrashView = viewMode === 'trash';

  return (
    <section className="w-full h-full flex flex-col cn-surface overflow-hidden">
      {/* Pane Header */}
      <div className="px-4 py-3 border-b cn-border flex items-center justify-between gap-2 cn-surface-alt">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold cn-text">
            <span className="truncate">
              {searchQuery.trim() && !isTrashView ? '搜尋結果' : VIEW_TITLES[viewMode]}
            </span>
            <span className="font-mono tabular-nums text-xs font-medium cn-text-muted shrink-0">
              {cases.length}
            </span>
          </div>
          <div className="text-xs cn-text-muted truncate mt-0.5">
            {searchQuery.trim()
              ? `所有記事本中包含「${searchQuery.trim()}」的案件，點選即可開啟`
              : isTrashView
              ? '刪除的案件暫存於此，可隨時還原或永久刪除'
              : selectedNotebookName}
            {!searchQuery.trim() && !isTrashView && selectedTag ? ` · #${selectedTag}` : ''}
          </div>
        </div>

        {isTrashView ? (
          cases.length > 0 && (
            <button
              type="button"
              onClick={onEmptyTrash}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 dark:text-red-300 dark:bg-red-950/40 dark:hover:bg-red-950/70 dark:border-red-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              title="永久刪除回收桶內所有案件"
            >
              <Trash2 className="w-3.5 h-3.5" />
              清空回收桶
            </button>
          )
        ) : (
          <select
            value={sortMode}
            onChange={(e) => onChangeSortMode(e.target.value as SortMode)}
            aria-label="排序方式"
            className="text-xs font-medium cn-text-secondary cn-surface border cn-border rounded-md px-2 py-1.5 focus:outline-none shrink-0 cursor-pointer"
          >
            {(Object.keys(SORT_MODE_LABEL) as SortMode[]).map((m) => (
              <option key={m} value={m}>
                {SORT_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Case List */}
      <div className="flex-1 overflow-y-auto divide-y cn-border">
        {cases.map((c) => {
          const isSelected = c.id === selectedCaseId;
          const nb = nbMap.get(c.notebookId);
          const tasks = tasksByCase[c.id] ?? [];
          const doneCount = tasks.filter((t) => t.completed).length;
          const trashed = c.status === 'trashed';

          return (
            <div
              key={c.id}
              onClick={() => onSelectCase(c.id)}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectCase(c.id);
                }
              }}
              className={`group px-4 py-3.5 transition-colors cursor-pointer outline-none ${
                isSelected
                  ? 'cn-accent-soft'
                  : 'hover:bg-slate-100/70 dark:hover:bg-slate-800/50'
              }`}
            >
              {/* Top line: Case code + semantic priority/status text + date */}
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="flex items-center gap-2 min-w-0 text-xs">
                  {c.pinned && !trashed && (
                    <Pin className="w-3 h-3 cn-accent-text fill-current shrink-0" aria-label="已置頂" />
                  )}
                  <span className="font-mono tabular-nums font-medium cn-text-muted shrink-0">
                    <Highlight text={c.caseCode} query={searchQuery} />
                  </span>
                  {trashed ? (
                    <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-400 font-medium whitespace-nowrap shrink-0">
                      <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                      已刪除
                    </span>
                  ) : (
                    <>
                      {c.priority === 'high' && (
                        <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-semibold whitespace-nowrap shrink-0">
                          <Flame className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                          重點處理
                        </span>
                      )}
                      {c.status === 'archived' && (
                        <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium whitespace-nowrap shrink-0">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                          已歸檔
                        </span>
                      )}
                    </>
                  )}
                </div>
                <span className="font-mono tabular-nums text-xs cn-text-muted shrink-0">
                  {formatShortDate(trashed ? c.deletedAt ?? c.updatedAt : c.updatedAt)}
                </span>
              </div>

              {/* Subject */}
              <h3
                className={`text-sm font-semibold leading-snug line-clamp-2 mb-1 ${
                  !c.title.trim()
                    ? 'cn-text-muted italic font-normal'
                    : c.status === 'archived' || trashed
                    ? 'cn-text-muted'
                    : 'cn-text'
                }`}
              >
                {c.title.trim() ? <Highlight text={c.title} query={searchQuery} /> : '（未填寫主旨）'}
              </h3>

              {/* Content snippet */}
              <p className="text-xs cn-text-secondary line-clamp-1 mb-2">
                {(() => {
                  const hit = matchSnippet(c, searchQuery);
                  if (hit) return <Highlight text={hit} query={searchQuery} />;
                  return (c.customerIssue ?? '').trim() || contentToPlainText(c.content).trim() || '尚無處理內容紀錄';
                })()}
              </p>

              {/* Bottom unboxed metadata + quick hover actions */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs cn-text-muted min-w-0 truncate">
                  <span className="truncate">{nb?.name ?? '未分類／已刪除記事本'}</span>
                  {c.tags.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">
                        {c.tags
                          .slice(0, 2)
                          .map((t) => `#${t}`)
                          .join(' ')}
                        {c.tags.length > 2 ? ` +${c.tags.length - 2}` : ''}
                      </span>
                    </>
                  )}
                  {tasks.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums shrink-0">
                        任務 {doneCount}/{tasks.length}
                      </span>
                    </>
                  )}
                </div>

                {/* Quick hover actions */}
                <div
                  className="flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  {trashed ? (
                    <>
                      <button
                        type="button"
                        onClick={() => onQuickRestoreCase(c)}
                        title="還原此案件"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium cn-accent-text hover:bg-slate-200/70 dark:hover:bg-slate-700 rounded transition-colors cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        還原
                      </button>
                      <button
                        type="button"
                        onClick={() => onQuickDeleteCase(c)}
                        title="永久刪除此案件"
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                        永久刪除
                      </button>
                    </>
                  ) : (
                    <>
                      {c.status === 'pending' && (
                        <button
                          type="button"
                          onClick={() => onQuickTogglePriority(c)}
                          title={c.priority === 'high' ? '設為一般處理' : '標記重點處理'}
                          className={`p-1 rounded hover:bg-slate-200/70 dark:hover:bg-slate-700 transition-colors cursor-pointer ${
                            c.priority === 'high'
                              ? 'text-amber-600'
                              : 'cn-text-muted hover:text-amber-600'
                          }`}
                        >
                          <Flame className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {c.status === 'pending' && notebooks.length > 1 && (
                        <div className="relative inline-flex items-center">
                          <select
                            aria-label="快速搬移記事本"
                            title="搬移至其他記事本"
                            value={c.notebookId}
                            onChange={(e) => onQuickMoveNotebook(c, e.target.value)}
                            className="w-6 h-6 opacity-0 absolute inset-0 cursor-pointer"
                          >
                            {notebooks.map((targetNb) => (
                              <option key={targetNb.id} value={targetNb.id}>
                                搬移至：{targetNb.name}
                              </option>
                            ))}
                          </select>
                          <span className="p-1 rounded cn-text-muted hover:cn-text hover:bg-slate-200/70 dark:hover:bg-slate-700 pointer-events-none">
                            <FolderInput className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => onQuickArchiveToggle(c)}
                        title={c.status === 'archived' ? '重新開啟案件' : '標記已處理並歸檔'}
                        className="p-1 rounded cn-text-muted hover:text-emerald-600 hover:bg-slate-200/70 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                      >
                        {c.status === 'archived' ? (
                          <RotateCcw className="w-3.5 h-3.5" />
                        ) : (
                          <Archive className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onQuickDeleteCase(c)}
                        title="移至回收桶"
                        className="p-1 rounded cn-text-muted hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          );
        })}

        {cases.length === 0 && (
          <div className="px-6 py-14 text-center">
            {isTrashView ? (
              <>
                <Trash2 className="w-8 h-8 cn-text-muted mx-auto mb-2.5 opacity-60" />
                <p className="text-sm font-medium cn-text mb-1">
                  {searchQuery.trim() ? '回收桶內沒有符合搜尋的案件' : '回收桶目前是空的'}
                </p>
                <p className="text-xs cn-text-muted leading-relaxed">
                  刪除的案件會先移至此處保留，您可以隨時反悔還原，或在這裡永久刪除。
                </p>
              </>
            ) : (
              <>
                <p className="text-sm font-medium cn-text mb-1">
                  {searchQuery.trim()
                    ? '無符合的案件'
                    : totalCasesInWorkspace === 0
                    ? '尚未有任何立案案件'
                    : selectedNotebookName && selectedNotebookName !== '全部記事本'
                    ? `「${selectedNotebookName}」無案件`
                    : '無案件'}
                </p>
                <p className="text-xs cn-text-muted mb-5 leading-relaxed">
                  {searchQuery.trim()
                    ? `找不到包含「${searchQuery.trim()}」的案件。`
                    : totalCasesInWorkspace === 0
                    ? '立即建立第一筆案件紀錄，或載入範例資料體驗完整功能。'
                    : '可以切換處理狀態，或直接新增案件。'}
                </p>
                {!searchQuery.trim() && (
                <div className="flex flex-col items-center gap-2.5">
                  <button
                    type="button"
                    onClick={onCreateCase}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white cn-accent-bg rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    新增立案案件
                  </button>
                  {totalCasesInWorkspace === 0 && onSeedStarter && (
                    <button
                      type="button"
                      onClick={onSeedStarter}
                      disabled={seeding}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium cn-text cn-surface-alt border cn-border hover:opacity-90 disabled:opacity-60 rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Sparkles className="w-3.5 h-3.5 cn-accent-text" />
                      {seeding ? '正在建立範例資料...' : '載入範例記事本與案件'}
                    </button>
                  )}
                </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
