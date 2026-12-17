import {
  Archive,
  BookOpen,
  Edit2,
  Flame,
  FolderOpen,
  Hash,
  Inbox,
  Layers,
  PanelLeftClose,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { NOTEBOOK_SORT_LABEL, type Notebook, type NotebookColor, type NotebookSortMode, type ViewMode } from '../types';

interface SidebarProps {
  notebooks: Notebook[];
  notebookSortMode?: NotebookSortMode;
  onChangeNotebookSortMode?: (mode: NotebookSortMode) => void;
  selectedNotebookId: string | 'all';
  onSelectNotebook: (id: string | 'all') => void;
  viewMode: ViewMode;
  onSelectViewMode: (mode: ViewMode) => void;
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  allTags: { tag: string; count: number }[];
  counts: {
    pending: number;
    priority: number;
    archived: number;
    all: number;
    trash: number;
    byNotebook: Record<string, number>;
  };
  onNewNotebook: () => void;
  onEditNotebook: (nb: Notebook) => void;
  onDeleteNotebook: (nb: Notebook) => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onCollapseDesktop?: () => void;
  /** Render only the small-screen drawer, not the desktop rail. */
  drawerOnly?: boolean;
}

const COLOR_DOT_CLASS: Record<NotebookColor, string> = {
  slate: 'bg-slate-500',
  cobalt: 'bg-blue-600',
  emerald: 'bg-emerald-600',
  amber: 'bg-amber-600',
  rose: 'bg-rose-600',
};

export function Sidebar({
  notebooks,
  notebookSortMode,
  onChangeNotebookSortMode,
  selectedNotebookId,
  onSelectNotebook,
  viewMode,
  onSelectViewMode,
  selectedTag,
  onSelectTag,
  allTags,
  counts,
  onNewNotebook,
  onEditNotebook,
  onDeleteNotebook,
  mobileOpen,
  onCloseMobile,
  onCollapseDesktop,
  drawerOnly = false,
}: SidebarProps) {
  const navViews: {
    id: ViewMode;
    label: string;
    count: number;
    icon: typeof Inbox;
    accent?: string;
    dividerBefore?: boolean;
  }[] = [
    { id: 'pending', label: '未處理案件', count: counts.pending, icon: Inbox },
    { id: 'priority', label: '重點處理', count: counts.priority, icon: Flame, accent: 'text-amber-700' },
    { id: 'archived', label: '已歸檔案件', count: counts.archived, icon: Archive },
    { id: 'all', label: '全部案件', count: counts.all, icon: Layers },
    {
      id: 'trash',
      label: '回收桶',
      count: counts.trash,
      icon: Trash2,
      accent: 'text-rose-600 dark:text-rose-400',
      dividerBefore: true,
    },
  ];

  const content = (
    <div className="h-full w-full flex flex-col cn-surface-alt select-none overflow-hidden">
      {/* Mobile Header */}
      <div className="lg:hidden flex items-center justify-between px-4 py-3 border-b cn-border cn-surface shrink-0">
        <span className="text-sm font-bold cn-text">導覽與分類</span>
        <button
          type="button"
          onClick={onCloseMobile}
          className="p-1.5 rounded-md cn-text-muted hover:cn-text hover:bg-slate-200/50 dark:hover:bg-slate-800"
          aria-label="關閉側邊欄"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-3.5 space-y-5">
        {/* Views Section */}
        <div>
          <div className="px-2 mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold cn-text-muted tracking-wide">
              處理狀態
            </span>
            {onCollapseDesktop && (
              <button
                type="button"
                onClick={onCollapseDesktop}
                title="隱藏導覽欄"
                aria-label="隱藏導覽欄"
                className="hidden lg:inline-flex p-1 rounded cn-text-muted hover:cn-text hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <PanelLeftClose className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <nav className="space-y-0.5">
            {navViews.map((item) => {
              const Icon = item.icon;
              const active = viewMode === item.id;
              return (
                <div key={item.id}>
                  {item.dividerBefore && <div className="my-1.5 border-t cn-border" />}
                  <button
                    type="button"
                    onClick={() => {
                      onSelectViewMode(item.id);
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-sm transition-colors cursor-pointer ${
                      active
                        ? item.id === 'trash'
                          ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300 font-semibold'
                          : 'cn-accent-soft font-semibold'
                        : 'cn-text-secondary hover:bg-slate-200/50 dark:hover:bg-slate-800/70 font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active
                            ? item.id === 'trash'
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'cn-accent-text'
                            : item.accent ?? 'cn-text-muted'
                        }`}
                      />
                      <span className="truncate whitespace-nowrap">{item.label}</span>
                    </span>
                    <span
                      className={`font-mono tabular-nums text-xs ml-2 shrink-0 ${
                        active
                          ? item.id === 'trash'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'cn-accent-text'
                          : 'cn-text-muted'
                      }`}
                    >
                      {item.count}
                    </span>
                  </button>
                </div>
              );
            })}
          </nav>
        </div>

        {/* Notebooks Section */}
        <div>
          <div className="flex items-center justify-between px-2 mb-2">
            <span className="text-xs font-semibold cn-text-muted tracking-wide">記事本</span>
            {notebookSortMode && onChangeNotebookSortMode && (
              <select
                value={notebookSortMode}
                onChange={(e) => onChangeNotebookSortMode(e.target.value as NotebookSortMode)}
                className="ml-auto mr-1 text-[11px] cn-text-secondary cn-surface border cn-border rounded px-1 py-0.5 focus:outline-none cursor-pointer"
                title="記事本排序"
                aria-label="記事本排序"
              >
                {(Object.keys(NOTEBOOK_SORT_LABEL) as NotebookSortMode[]).map((m) => (
                  <option key={m} value={m}>
                    {NOTEBOOK_SORT_LABEL[m]}
                  </option>
                ))}
              </select>
            )}
            <button
              type="button"
              onClick={onNewNotebook}
              className="inline-flex items-center gap-1 text-xs font-medium cn-accent-text hover:opacity-80 px-1.5 py-0.5 rounded transition-opacity cursor-pointer whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              新增
            </button>
          </div>

          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                onSelectNotebook('all');
                onCloseMobile();
              }}
              className={`w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-sm transition-colors cursor-pointer ${
                selectedNotebookId === 'all'
                  ? 'cn-surface cn-text font-semibold shadow-xs border cn-border'
                  : 'cn-text-secondary hover:bg-slate-200/50 dark:hover:bg-slate-800/70 font-medium border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <FolderOpen className="w-4 h-4 cn-text-muted shrink-0" />
                <span className="truncate whitespace-nowrap">全部記事本</span>
              </span>
              <span className="font-mono tabular-nums text-xs cn-text-muted shrink-0">
                {notebooks.length}
              </span>
            </button>

            {notebooks.map((nb) => {
              const active = selectedNotebookId === nb.id;
              const nbCount = counts.byNotebook[nb.id] ?? 0;
              return (
                <div
                  key={nb.id}
                  className={`group flex items-center justify-between rounded-lg transition-colors ${
                    active
                      ? 'cn-surface cn-text shadow-xs border cn-border'
                      : 'cn-text-secondary hover:bg-slate-200/50 dark:hover:bg-slate-800/70 border border-transparent'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectNotebook(nb.id);
                      onCloseMobile();
                    }}
                    className="flex-1 min-w-0 flex items-center gap-2.5 px-2.5 py-2 text-left text-sm cursor-pointer"
                  >
                    <span
                      className={`w-2 h-2 rounded-xs shrink-0 ${COLOR_DOT_CLASS[nb.color]}`}
                      aria-hidden="true"
                    />
                    <span className={`truncate ${active ? 'font-semibold' : 'font-medium'}`}>
                      {nb.name}
                    </span>
                  </button>
                  <div className="flex items-center gap-1 pr-2 shrink-0">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onEditNotebook(nb);
                      }}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded cn-text-muted hover:cn-text hover:bg-slate-200/60 dark:hover:bg-slate-700 transition-opacity cursor-pointer"
                      aria-label={`編輯 ${nb.name}`}
                      title="編輯記事本"
                    >
                      <Edit2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteNotebook(nb);
                      }}
                      className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded cn-text-muted hover:text-red-600 hover:bg-red-500/10 transition-opacity cursor-pointer"
                      aria-label={`刪除 ${nb.name}`}
                      title="刪除記事本"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                    <span className="font-mono tabular-nums text-xs cn-text-muted ml-0.5 min-w-[1.25rem] text-right">
                      {nbCount}
                    </span>
                  </div>
                </div>
              );
            })}

            {notebooks.length === 0 && (
              <div className="px-2.5 py-3 text-xs cn-text-muted flex items-center gap-2">
                <BookOpen className="w-3.5 h-3.5 shrink-0" />
                <span>尚未建立記事本</span>
              </div>
            )}
          </div>
        </div>

        {/* Tags Section */}
        <div>
          <div className="flex items-center justify-between px-2 mb-2">
            <span className="text-xs font-semibold cn-text-muted tracking-wide">標籤分類</span>
            {selectedTag && (
              <button
                type="button"
                onClick={() => onSelectTag(null)}
                className="text-xs cn-accent-text hover:underline cursor-pointer whitespace-nowrap"
              >
                清除篩選
              </button>
            )}
          </div>

          {allTags.length > 0 ? (
            <div className="space-y-0.5">
              {allTags.map(({ tag, count }) => {
                const active = selectedTag === tag;
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => {
                      onSelectTag(active ? null : tag);
                      onCloseMobile();
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-sm transition-colors cursor-pointer ${
                      active
                        ? 'cn-accent-soft font-semibold'
                        : 'cn-text-secondary hover:bg-slate-200/50 dark:hover:bg-slate-800/70 font-medium'
                    }`}
                  >
                    <span className="flex items-center gap-2 min-w-0">
                      <Hash className="w-3.5 h-3.5 cn-text-muted shrink-0" />
                      <span className="truncate">{tag}</span>
                    </span>
                    <span className="font-mono tabular-nums text-xs cn-text-muted shrink-0">
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <p className="px-2.5 text-xs cn-text-muted">為案件加上標籤即可在此分類篩選</p>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop rail (sized by parent container) */}
      {!drawerOnly && (
        <aside className="hidden lg:block w-full h-full overflow-hidden">{content}</aside>
      )}

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/30"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative w-72 max-w-[85vw] h-full z-50 shadow-xl">{content}</aside>
        </div>
      )}
    </>
  );
}
