import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Archive,
  ArrowDownUp,
  CalendarRange,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clock,
  Edit2,
  FileText,
  Flame,
  FolderOpen,
  Pin,
  Plus,
  SearchX,
  Trash2,
} from 'lucide-react';
import {
  NOTEBOOK_SORT_LABEL,
  SORT_MODE_LABEL,
  type CaseRecord,
  type Notebook,
  type NotebookColor,
  type NotebookSortMode,
  type SortMode,
  type ViewMode,
} from '../types';
import { getTimestampMillis } from '../utils/exportCases';
import { Highlight } from './Highlight';

const COLOR_DOT_CLASS: Record<NotebookColor, string> = {
  slate: 'bg-slate-500',
  cobalt: 'bg-blue-600',
  emerald: 'bg-emerald-600',
  amber: 'bg-amber-600',
  rose: 'bg-rose-600',
};

const ORPHAN_ID = '__orphan__';
const NO_MONTH = '未知日期';

interface CaseTreePaneProps {
  notebooks: Notebook[];
  /** Cases for the current status view / tag / search, across all notebooks, already sorted. */
  cases: CaseRecord[];
  selectedNotebookId: string | 'all';
  selectedCaseId: string | null;
  viewMode: ViewMode;
  searchQuery: string;
  selectedTag: string | null;
  onClearTag: () => void;
  onSelectNotebook: (id: string | 'all') => void;
  onSelectCase: (id: string) => void;
  onNewNotebook: () => void;
  onEditNotebook: (nb: Notebook) => void;
  onDeleteNotebook: (nb: Notebook) => void;
  notebookSortMode: NotebookSortMode;
  onChangeNotebookSortMode: (mode: NotebookSortMode) => void;
  caseSortMode: SortMode;
  onChangeCaseSortMode: (mode: SortMode) => void;
  /** Recently opened cases, most recent first. */
  recentCases: CaseRecord[];
  onOpenRecent: (id: string) => void;
  onClearRecent: () => void;
  onTogglePin: (caseId: string, pinned: boolean) => void;
}

const SELECT_CLASS =
  'min-w-0 flex-1 text-[11px] cn-text-secondary cn-surface border cn-border rounded px-1 py-0.5 focus:outline-none cursor-pointer';
const ICON_BTN =
  'p-1 rounded cn-text-muted hover:cn-text hover:bg-slate-200/60 dark:hover:bg-slate-700/60 cursor-pointer';

const VIEW_LABEL: Record<ViewMode, string> = {
  pending: '未處理',
  priority: '重點處理',
  archived: '已歸檔',
  all: '全部',
  trash: '回收桶',
};

/**
 * The month a case was filed in, "YYYY-MM": taken from the case code when it
 * starts with a date (A20261011…), otherwise from when the case was created.
 */
export function caseMonthKey(c: CaseRecord): string {
  const m = /^[A-Za-z]*(\d{4})(\d{2})(\d{2})/.exec(c.caseCode.trim());
  if (m) {
    const month = Number(m[2]);
    if (month >= 1 && month <= 12) return `${m[1]}-${m[2]}`;
  }
  const t = getTimestampMillis(c.createdAt);
  if (!t) return NO_MONTH;
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

interface TreePrefs {
  groupByMonth: boolean;
  recentOpen: boolean;
}

function loadTreePrefs(): TreePrefs {
  const fallback: TreePrefs = { groupByMonth: true, recentOpen: true };
  try {
    const raw = JSON.parse(localStorage.getItem('casenote_tree_v1') ?? '{}');
    return {
      groupByMonth: typeof raw.groupByMonth === 'boolean' ? raw.groupByMonth : fallback.groupByMonth,
      recentOpen: typeof raw.recentOpen === 'boolean' ? raw.recentOpen : fallback.recentOpen,
    };
  } catch {
    return fallback;
  }
}

export function CaseTreePane({
  notebooks,
  cases,
  selectedNotebookId,
  selectedCaseId,
  viewMode,
  searchQuery,
  selectedTag,
  onClearTag,
  onSelectNotebook,
  onSelectCase,
  onNewNotebook,
  onEditNotebook,
  onDeleteNotebook,
  notebookSortMode,
  onChangeNotebookSortMode,
  caseSortMode,
  onChangeCaseSortMode,
  recentCases,
  onOpenRecent,
  onClearRecent,
  onTogglePin,
}: CaseTreePaneProps) {
  const searching = searchQuery.trim().length > 0;
  const canPin = viewMode !== 'trash';
  const [expanded, setExpanded] = useState<Set<string>>(
    () => new Set(selectedNotebookId !== 'all' ? [selectedNotebookId] : [])
  );
  const [prefs, setPrefs] = useState<TreePrefs>(loadTreePrefs);
  useEffect(() => {
    try {
      localStorage.setItem('casenote_tree_v1', JSON.stringify(prefs));
    } catch {
      // Ignore storage write errors
    }
  }, [prefs]);
  /** Month groups the user opened or closed by hand ("nbId|YYYY-MM" → open). */
  const [monthOpen, setMonthOpen] = useState<Map<string, boolean>>(() => new Map());
  /** After "全部展開" every month group is open by default, otherwise only the newest. */
  const [allMonthsOpen, setAllMonthsOpen] = useState(false);

  const byNotebook = useMemo(() => {
    const known = new Set(notebooks.map((n) => n.id));
    const map = new Map<string, CaseRecord[]>();
    for (const c of cases) {
      const key = known.has(c.notebookId) ? c.notebookId : ORPHAN_ID;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(c);
    }
    return map;
  }, [cases, notebooks]);

  // Keep the branch that holds the open case (or the chosen notebook) expanded.
  const selectedCase = cases.find((c) => c.id === selectedCaseId);
  const selectedCaseNotebook = selectedCase?.notebookId;
  useEffect(() => {
    const open = [selectedNotebookId, selectedCaseNotebook].filter(
      (x): x is string => typeof x === 'string' && x !== 'all'
    );
    if (open.length === 0) return;
    setExpanded((prev) => {
      if (open.every((id) => prev.has(id))) return prev;
      const next = new Set(prev);
      open.forEach((id) => next.add(id));
      return next;
    });
  }, [selectedNotebookId, selectedCaseNotebook]);

  // Opening a case (e.g. from 最近開啟) also opens its month group.
  const selectedMonthKey = selectedCase ? `${selectedCase.notebookId}|${caseMonthKey(selectedCase)}` : null;
  useEffect(() => {
    if (!selectedMonthKey) return;
    setMonthOpen((prev) => {
      if (prev.get(selectedMonthKey) !== false) return prev;
      const next = new Map(prev);
      next.delete(selectedMonthKey);
      return next;
    });
  }, [selectedMonthKey]);

  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const branches: { id: string; nb: Notebook | null; name: string; items: CaseRecord[] }[] = [
    ...notebooks.map((nb) => ({ id: nb.id, nb, name: nb.name, items: byNotebook.get(nb.id) ?? [] })),
    ...(byNotebook.has(ORPHAN_ID)
      ? [{ id: ORPHAN_ID, nb: null, name: '（記事本已刪除）', items: byNotebook.get(ORPHAN_ID)! }]
      : []),
  ].filter((b) => !searching || b.items.length > 0);

  const expandAll = () => {
    setExpanded(new Set(branches.map((b) => b.id)));
    setMonthOpen(new Map());
    setAllMonthsOpen(true);
  };
  const collapseAll = () => {
    setExpanded(new Set());
    setMonthOpen(new Map());
    setAllMonthsOpen(false);
  };

  const scopeLabel = searching
    ? `搜尋「${searchQuery.trim()}」：${cases.length} 筆`
    : `${VIEW_LABEL[viewMode]}・${cases.length} 筆`;

  const renderLeaf = (c: CaseRecord, opts: { notebookName?: string } = {}): ReactNode => {
    const sel = c.id === selectedCaseId;
    return (
      <div
        key={c.id}
        className={`group/leaf flex items-center rounded-md ${
          sel ? 'cn-accent-soft font-semibold' : 'cn-text hover:bg-slate-200/50 dark:hover:bg-slate-800/70'
        }`}
      >
        <button
          type="button"
          role="treeitem"
          aria-selected={sel}
          onClick={() => (opts.notebookName !== undefined ? onOpenRecent(c.id) : onSelectCase(c.id))}
          className="flex-1 min-w-0 flex items-center gap-1.5 pl-2 py-1.5 text-left cursor-pointer"
          title={`${c.caseCode} ${c.title}${opts.notebookName ? `（${opts.notebookName}）` : ''}`}
        >
          {c.status === 'archived' ? (
            <Archive className="w-3.5 h-3.5 cn-text-muted shrink-0" />
          ) : c.priority === 'high' ? (
            <Flame className="w-3.5 h-3.5 text-amber-600 shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 cn-text-muted shrink-0" />
          )}
          <span className="font-mono text-[11px] cn-text-muted shrink-0">
            <Highlight text={c.caseCode} query={searchQuery} />
          </span>
          <span className="text-xs truncate">
            {c.title.trim() ? <Highlight text={c.title} query={searchQuery} /> : '（未填寫主旨）'}
          </span>
          {opts.notebookName && (
            <span className="text-[10px] cn-text-muted truncate shrink-[2] ml-auto">{opts.notebookName}</span>
          )}
        </button>
        {canPin && opts.notebookName === undefined ? (
          <button
            type="button"
            onClick={() => onTogglePin(c.id, !c.pinned)}
            className={`p-1 mr-1 rounded cursor-pointer shrink-0 ${
              c.pinned
                ? 'cn-accent-text'
                : 'opacity-0 group-hover/leaf:opacity-100 focus:opacity-100 cn-text-muted hover:cn-text'
            }`}
            title={c.pinned ? '取消置頂' : '置頂（固定在記事本最上方）'}
            aria-label={c.pinned ? `取消置頂 ${c.caseCode}` : `置頂 ${c.caseCode}`}
            aria-pressed={!!c.pinned}
          >
            <Pin className={`w-3 h-3 ${c.pinned ? 'fill-current' : ''}`} />
          </button>
        ) : (
          <span className="w-1 shrink-0" />
        )}
      </div>
    );
  };

  /** Cases of one notebook: pinned first, then month groups (or a flat list). */
  const renderItems = (branchId: string, items: CaseRecord[]): ReactNode => {
    if (items.length === 0) return <div className="px-2 py-1.5 text-xs cn-text-muted">無案件</div>;
    const pinned = items.filter((c) => c.pinned);
    const rest = items.filter((c) => !c.pinned);
    if (searching || !prefs.groupByMonth) return items.map((c) => renderLeaf(c));

    const groups = new Map<string, CaseRecord[]>();
    for (const c of rest) {
      const k = caseMonthKey(c);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(c);
    }
    const oldestFirst = caseSortMode === 'codeAsc';
    const keys = [...groups.keys()].sort((a, b) => {
      if (a === NO_MONTH || b === NO_MONTH) return a === NO_MONTH ? 1 : -1;
      return oldestFirst ? a.localeCompare(b) : b.localeCompare(a);
    });
    const newest = keys.filter((k) => k !== NO_MONTH).sort().pop();

    return (
      <>
        {pinned.map((c) => renderLeaf(c))}
        {keys.map((k) => {
          const key = `${branchId}|${k}`;
          const list = groups.get(k)!;
          const hasSelected = list.some((c) => c.id === selectedCaseId);
          const open = monthOpen.get(key) ?? (allMonthsOpen || k === newest || hasSelected);
          return (
            <div key={key}>
              <button
                type="button"
                onClick={() =>
                  setMonthOpen((prev) => {
                    const next = new Map(prev);
                    next.set(key, !open);
                    return next;
                  })
                }
                aria-expanded={open}
                className="w-full flex items-center gap-1 px-1 py-1 rounded text-[11px] font-semibold cn-text-muted hover:cn-text hover:bg-slate-200/50 dark:hover:bg-slate-800/70 cursor-pointer"
              >
                {open ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                <span className="font-mono tracking-wide">{k}</span>
                <span className="font-mono font-normal">({list.length})</span>
              </button>
              {open && <div className="ml-2 pl-1.5 border-l cn-border space-y-px">{list.map((c) => renderLeaf(c))}</div>}
            </div>
          );
        })}
      </>
    );
  };

  const nbName = new Map(notebooks.map((n) => [n.id, n.name]));

  return (
    <section className="h-full w-full flex flex-col cn-surface-alt border-r cn-border select-none overflow-hidden">
      <div className="flex items-center justify-between gap-1 px-3 py-2.5 border-b cn-border cn-surface shrink-0">
        <div className="min-w-0">
          <div className="text-xs font-semibold cn-text">記事本與案件</div>
          <div className="text-[11px] cn-text-muted truncate">
            {scopeLabel}
            {selectedTag && (
              <>
                {' '}・#{selectedTag}{' '}
                <button type="button" onClick={onClearTag} className="cn-accent-text hover:underline cursor-pointer">
                  清除
                </button>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setPrefs((p) => ({ ...p, groupByMonth: !p.groupByMonth }))}
            className={`${ICON_BTN} ${prefs.groupByMonth ? 'cn-accent-text' : ''}`}
            title={prefs.groupByMonth ? '依月份分組：開（點一下改為不分組）' : '依月份分組：關（點一下依立案月份分組）'}
            aria-pressed={prefs.groupByMonth}
            aria-label="依月份分組"
          >
            <CalendarRange className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={expandAll} className={ICON_BTN} title="全部展開" aria-label="全部展開" disabled={searching}>
            <ChevronsUpDown className="w-3.5 h-3.5" />
          </button>
          <button type="button" onClick={collapseAll} className={ICON_BTN} title="全部收合" aria-label="全部收合" disabled={searching}>
            <ChevronsDownUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onNewNotebook}
            className="inline-flex items-center gap-1 text-xs font-medium cn-accent-text hover:opacity-80 px-1.5 py-0.5 rounded cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            記事本
          </button>
        </div>
      </div>

      <div className="flex items-center gap-1.5 px-3 py-1.5 border-b cn-border shrink-0">
        <ArrowDownUp className="w-3.5 h-3.5 cn-text-muted shrink-0" aria-hidden="true" />
        <label className="flex items-center gap-1 min-w-0 flex-1 text-[11px] cn-text-muted">
          <span className="shrink-0">記事本</span>
          <select
            value={notebookSortMode}
            onChange={(e) => onChangeNotebookSortMode(e.target.value as NotebookSortMode)}
            className={SELECT_CLASS}
            title="記事本排序"
          >
            {(Object.keys(NOTEBOOK_SORT_LABEL) as NotebookSortMode[]).map((m) => (
              <option key={m} value={m}>
                {NOTEBOOK_SORT_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-1 min-w-0 flex-1 text-[11px] cn-text-muted">
          <span className="shrink-0">案件</span>
          <select
            value={caseSortMode}
            onChange={(e) => onChangeCaseSortMode(e.target.value as SortMode)}
            disabled={viewMode === 'trash'}
            className={`${SELECT_CLASS} disabled:opacity-50 disabled:cursor-default`}
            title={viewMode === 'trash' ? '回收桶依刪除時間排序' : '案件排序'}
          >
            {(Object.keys(SORT_MODE_LABEL) as SortMode[]).map((m) => (
              <option key={m} value={m}>
                {SORT_MODE_LABEL[m]}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="flex-1 overflow-y-auto px-2 py-2" role="tree" aria-label="記事本與案件">
        {!searching && recentCases.length > 0 && (
          <div className="mb-2 pb-2 border-b cn-border">
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => setPrefs((p) => ({ ...p, recentOpen: !p.recentOpen }))}
                aria-expanded={prefs.recentOpen}
                className="flex-1 flex items-center gap-1.5 px-1 py-1 text-[11px] font-semibold cn-text-muted hover:cn-text cursor-pointer"
              >
                {prefs.recentOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                <Clock className="w-3.5 h-3.5" />
                最近開啟
                <span className="font-mono font-normal">({recentCases.length})</span>
              </button>
              {prefs.recentOpen && (
                <button
                  type="button"
                  onClick={onClearRecent}
                  className="text-[11px] cn-text-muted hover:cn-text px-1.5 cursor-pointer"
                  title="清除最近開啟紀錄（不會刪除案件）"
                >
                  清除
                </button>
              )}
            </div>
            {prefs.recentOpen && (
              <div className="space-y-px mt-0.5">
                {recentCases.map((c) => renderLeaf(c, { notebookName: nbName.get(c.notebookId) ?? '' }))}
              </div>
            )}
          </div>
        )}

        {!searching && (
          <button
            type="button"
            onClick={() => onSelectNotebook('all')}
            className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-sm cursor-pointer ${
              selectedNotebookId === 'all'
                ? 'cn-surface cn-text font-semibold shadow-xs border cn-border'
                : 'cn-text-secondary hover:bg-slate-200/50 dark:hover:bg-slate-800/70 border border-transparent'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <FolderOpen className="w-4 h-4 cn-text-muted shrink-0" />
              <span className="truncate">全部記事本</span>
            </span>
            <span className="font-mono tabular-nums text-xs cn-text-muted">{cases.length}</span>
          </button>
        )}

        {branches.map((b) => {
          const isOpen = searching || expanded.has(b.id);
          const active = selectedNotebookId === b.id;
          return (
            <div key={b.id} role="treeitem" aria-expanded={isOpen} className="mt-0.5">
              <div
                className={`group flex items-center rounded-md ${
                  active
                    ? 'cn-surface cn-text shadow-xs border cn-border'
                    : 'cn-text-secondary hover:bg-slate-200/50 dark:hover:bg-slate-800/70 border border-transparent'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggle(b.id)}
                  disabled={searching}
                  className="p-1.5 cn-text-muted hover:cn-text cursor-pointer disabled:cursor-default"
                  aria-label={isOpen ? `收合 ${b.name}` : `展開 ${b.name}`}
                >
                  {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!b.nb) {
                      toggle(b.id);
                      return;
                    }
                    if (!expanded.has(b.id)) toggle(b.id);
                    onSelectNotebook(b.id);
                  }}
                  className="flex-1 min-w-0 flex items-center gap-2 py-1.5 text-left text-sm cursor-pointer"
                >
                  <span
                    className={`w-2 h-2 rounded-xs shrink-0 ${b.nb ? COLOR_DOT_CLASS[b.nb.color] : 'bg-slate-400'}`}
                    aria-hidden="true"
                  />
                  <span className={`truncate ${active ? 'font-semibold' : 'font-medium'}`}>{b.name}</span>
                </button>
                {b.nb && (
                  <span className="flex items-center gap-0.5 pr-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onEditNotebook(b.nb!)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded cn-text-muted hover:cn-text cursor-pointer"
                      title="編輯記事本"
                      aria-label={`編輯 ${b.name}`}
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteNotebook(b.nb!)}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded cn-text-muted hover:text-red-600 cursor-pointer"
                      title="刪除記事本"
                      aria-label={`刪除 ${b.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </span>
                )}
                <span className="font-mono tabular-nums text-xs cn-text-muted pr-2 min-w-[1.5rem] text-right">
                  {b.items.length}
                </span>
              </div>

              {isOpen && (
                <div role="group" className="ml-[18px] pl-2 border-l cn-border mt-0.5 mb-1 space-y-px">
                  {renderItems(b.id, b.items)}
                </div>
              )}
            </div>
          );
        })}

        {searching && branches.length === 0 && (
          <div className="px-4 py-12 text-center">
            <SearchX className="w-8 h-8 cn-text-muted mx-auto mb-2 opacity-60" />
            <p className="text-sm font-medium cn-text">無符合的案件</p>
            <p className="text-xs cn-text-muted mt-1">找不到包含「{searchQuery.trim()}」的案件</p>
          </div>
        )}

        {!searching && notebooks.length === 0 && (
          <div className="px-3 py-6 text-xs cn-text-muted text-center">尚未建立記事本</div>
        )}
      </div>
    </section>
  );
}
