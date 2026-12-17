import { useMemo, useState } from 'react';
import { CheckCircle2, Circle, ExternalLink, Link2, Plus, Search, X } from 'lucide-react';
import type { CaseRecord, CaseTask, Notebook } from '../types';
import { formatTimestamp, getTimestampMillis } from '../utils/exportCases';
import { contentToPlainText } from '../utils/richContent';
import { RichContentEditor } from './RichContentEditor';

const STATUS_LABEL: Record<CaseRecord['status'], string> = {
  pending: '未處理',
  archived: '已歸檔',
  trashed: '回收桶',
};

const STATUS_CLASS: Record<CaseRecord['status'], string> = {
  pending: 'text-blue-700 bg-blue-500/10 dark:text-blue-300',
  archived: 'text-emerald-700 bg-emerald-500/10 dark:text-emerald-300',
  trashed: 'text-red-700 bg-red-500/10 dark:text-red-300',
};

function StatusBadge({ status }: { status: CaseRecord['status'] }) {
  return (
    <span className={`shrink-0 px-1.5 py-0.5 rounded text-[11px] font-medium ${STATUS_CLASS[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Section under the case: the list of related cases + a picker to add more   */
/* -------------------------------------------------------------------------- */
interface RelatedCasesSectionProps {
  currentCase: CaseRecord;
  related: CaseRecord[];
  allCases: CaseRecord[];
  notebooks: Notebook[];
  activeId: string | null;
  canEdit: boolean;
  onShow: (caseId: string) => void;
  onAdd: (caseIds: string[]) => Promise<void>;
  onRemove: (caseId: string) => Promise<void>;
}

export function RelatedCasesSection({
  currentCase,
  related,
  allCases,
  notebooks,
  activeId,
  canEdit,
  onShow,
  onAdd,
  onRemove,
}: RelatedCasesSectionProps) {
  const [picking, setPicking] = useState(false);
  const [query, setQuery] = useState('');
  const nbName = useMemo(() => new Map(notebooks.map((n) => [n.id, n.name])), [notebooks]);

  const candidates = useMemo(() => {
    if (!picking) return [];
    const taken = new Set([currentCase.id, ...related.map((r) => r.id)]);
    const q = query.trim().toLowerCase();
    return allCases
      .filter((c) => !taken.has(c.id) && c.status !== 'trashed')
      .filter((c) => {
        if (!q) return true;
        return [c.caseCode, c.title, c.customerIssue ?? '', contentToPlainText(c.content), ...c.tags]
          .join('\n')
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt))
      .slice(0, 50);
  }, [picking, query, allCases, currentCase.id, related]);

  return (
    <section className="pt-5 border-t cn-border">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2">
          <h3 className="text-sm font-semibold cn-text">相關案件</h3>
          <span className="font-mono tabular-nums text-xs cn-text-muted">{related.length}</span>
        </div>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              setPicking((v) => !v);
              setQuery('');
            }}
            className="inline-flex items-center gap-1 text-xs font-medium cn-accent-text hover:opacity-80 cursor-pointer"
          >
            {picking ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            {picking ? '完成' : '新增相關案件'}
          </button>
        )}
      </div>

      {picking && (
        <div className="mb-3 p-3 cn-surface-alt border cn-border rounded-xl">
          <div className="relative mb-2">
            <Search className="w-3.5 h-3.5 cn-text-muted absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜尋立案編號、主旨或內容，點選即加入（可加入多筆）"
              className="w-full pl-8 pr-3 py-1.5 text-sm cn-surface border cn-border cn-text rounded-lg focus:outline-none"
            />
          </div>
          <div className="max-h-64 overflow-y-auto space-y-1">
            {candidates.length === 0 ? (
              <p className="px-2 py-3 text-xs cn-text-muted text-center">無符合的案件</p>
            ) : (
              candidates.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => void onAdd([c.id])}
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left hover:bg-slate-500/10 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 cn-accent-text shrink-0" />
                  <span className="font-mono text-xs cn-text-muted shrink-0">{c.caseCode}</span>
                  <span className="text-sm cn-text truncate flex-1">{c.title || '（未命名）'}</span>
                  <span className="text-[11px] cn-text-muted shrink-0 hidden sm:inline">
                    {nbName.get(c.notebookId) ?? ''}
                  </span>
                  <StatusBadge status={c.status} />
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {related.length > 0 ? (
        <div className="space-y-1.5">
          {related.map((c) => {
            const active = c.id === activeId;
            return (
              <div
                key={c.id}
                className={`flex items-center gap-2 px-3 py-2 border rounded-lg transition-colors ${
                  active ? 'cn-accent-soft border-transparent' : 'cn-border hover:bg-slate-500/5'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onShow(c.id)}
                  title="在右側分割畫面顯示此案件"
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <Link2 className="w-3.5 h-3.5 cn-accent-text shrink-0" />
                  <span className="font-mono text-xs cn-text-muted shrink-0">{c.caseCode}</span>
                  <span className="text-sm cn-text truncate">{c.title || '（未命名）'}</span>
                  <StatusBadge status={c.status} />
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => void onRemove(c.id)}
                    title="取消關聯（不會刪除案件）"
                    className="p-1 cn-text-muted hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        !picking && (
          <p className="text-xs cn-text-muted">
            可把同一客戶、同一料號或前後相關的案件連在一起，點選後會在右側分割畫面顯示。
          </p>
        )
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Split-screen panel showing one related case (read-only)                    */
/* -------------------------------------------------------------------------- */
interface RelatedCasePanelProps {
  relatedCase: CaseRecord;
  tasks: CaseTask[];
  notebooks: Notebook[];
  onClose: () => void;
  onOpen: (caseId: string) => void;
}

export function RelatedCasePanel({
  relatedCase: c,
  tasks,
  notebooks,
  onClose,
  onOpen,
  highlightQuery,
}: RelatedCasePanelProps & { highlightQuery?: string }) {
  const nb = notebooks.find((n) => n.id === c.notebookId);
  const sortedTasks = [...tasks].sort((a, b) => a.sortOrder - b.sortOrder);
  return (
    <aside className="cn-related-panel w-1/2 min-w-[320px] h-full flex flex-col border-l-2 cn-border cn-surface">
      <div className="px-4 py-2.5 border-b cn-border flex items-center gap-2 cn-surface-alt">
        <Link2 className="w-4 h-4 cn-accent-text shrink-0" />
        <span className="text-xs font-semibold cn-text-secondary">相關案件</span>
        <span className="font-mono text-xs cn-text-muted truncate">{c.caseCode}</span>
        <div className="flex-1" />
        <button
          type="button"
          onClick={() => onOpen(c.id)}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium cn-text-secondary cn-surface border cn-border hover:opacity-90 rounded-md cursor-pointer whitespace-nowrap"
          title="切換到此案件進行編輯"
        >
          <ExternalLink className="w-3.5 h-3.5 cn-accent-text" />
          開啟此案件
        </button>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 cn-text-muted hover:opacity-80 rounded cursor-pointer"
          title="關閉分割畫面"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-5 py-5 space-y-5">
        <div>
          <div className="flex items-center gap-2 flex-wrap text-xs cn-text-muted mb-1.5">
            <StatusBadge status={c.status} />
            {c.priority === 'high' && (
              <span className="px-1.5 py-0.5 rounded text-[11px] font-medium text-orange-700 bg-orange-500/10">
                重點處理
              </span>
            )}
            <span>記事本：{nb?.name ?? '—'}</span>
            <span>·</span>
            <span className="font-mono">立案：{formatTimestamp(c.createdAt)}</span>
            <span>·</span>
            <span className="font-mono">更新：{formatTimestamp(c.updatedAt)}</span>
          </div>
          <h2 className="text-xl font-bold cn-text break-words">{c.title || '（未命名）'}</h2>
          {c.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {c.tags.map((t) => (
                <span key={t} className="px-2 py-0.5 rounded-md text-xs cn-accent-soft">
                  #{t}
                </span>
              ))}
            </div>
          )}
        </div>

        <div>
          <div className="text-xs font-semibold cn-text-secondary mb-1.5">客戶問題</div>
          <div className="p-3 cn-editor-prose cn-text cn-surface-alt border cn-border rounded-xl whitespace-pre-wrap break-words min-h-[2.5em]">
            {(c.customerIssue ?? '').trim() || <span className="cn-text-muted">（無）</span>}
          </div>
        </div>

        <div>
          <div className="text-xs font-semibold cn-text-secondary mb-1.5">處理內容與簡易紀錄</div>
          <div className="p-4 cn-surface-alt border cn-border rounded-xl">
            <RichContentEditor
              key={`${c.id}:${String(c.updatedAt)}`}
              initialContent={c.content}
              editable={false}
              highlightQuery={highlightQuery}
              placeholder="（無內容紀錄）"
              onChange={() => {}}
              onBlur={() => {}}
              onImageBusy={() => {}}
              onImageNotice={() => {}}
            />
          </div>
        </div>

        {sortedTasks.length > 0 && (
          <div>
            <div className="text-xs font-semibold cn-text-secondary mb-1.5">
              額外任務 {sortedTasks.filter((t) => t.completed).length}/{sortedTasks.length}
            </div>
            <div className="space-y-1">
              {sortedTasks.map((t) => (
                <div key={t.id} className="flex items-center gap-2 text-sm cn-text">
                  {t.completed ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <Circle className="w-4 h-4 cn-text-muted shrink-0" />
                  )}
                  <span className={t.completed ? 'line-through cn-text-muted' : ''}>{t.title}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
