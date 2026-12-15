import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  BookOpen,
  Columns3,
  Download,
  FilePlus2,
  LayoutPanelLeft,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Upload,
  X,
} from 'lucide-react';
import {
  archiveCase,
  createCase,
  createCaseLink,
  createCaseMedia,
  createNotebook,
  createTask,
  deleteCaseCascade,
  deleteCaseLink,
  deleteCaseMedia,
  deleteNotebookAndHandleCases,
  deleteTask,
  importWorkspaceBundle,
  loadWorkspaceSnapshot,
  moveCaseToNotebook,
  moveTaskToCase,
  reopenCase,
  seedStarterWorkspace,
  swapTaskOrder,
  toggleCasePriority,
  toggleTaskCompleted,
  updateCaseDetails,
  updateCaseMediaCaption,
  updateNotebook,
  updateTaskTitle,
} from './services/localWorkspaceStore';
import {
  DEFAULT_PREFERENCES,
  type CaseLink,
  type CaseMedia,
  type CasePriority,
  type CaseRecord,
  type CaseTask,
  type FontFamilyOption,
  type Notebook,
  type NotebookColor,
  type SortMode,
  type UserPreferences,
  type ViewMode,
} from './types';
import { Sidebar } from './components/Sidebar';
import { CaseListPane } from './components/CaseListPane';
import { ResizeHandle } from './components/ResizeHandle';
import { CaseEditorPane } from './components/CaseEditorPane';
import {
  ConfirmDeleteModal,
  DeleteNotebookModal,
  ExportModal,
  ImageLightboxModal,
  MoveTaskModal,
  NotebookModal,
} from './components/Modals';
import { SettingsModal } from './components/SettingsModal';
import { ImportModal } from './components/ImportModal';
import { getTimestampMillis } from './utils/exportCases';
import { parseImportFile } from './utils/importCases';
import {
  buildFullWorkspaceBackupJson,
  loadDirectoryHandle,
  writeFileToDirectory,
} from './utils/localFsSync';

const FONT_CSS_MAP: Record<FontFamilyOption, string> = {
  sans: '"Plus Jakarta Sans", "Noto Sans TC", "Microsoft JhengHei UI", "Microsoft JhengHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  serif: '"Noto Serif TC", "PMingLiU", Georgia, serif',
  mono: '"JetBrains Mono", "Noto Sans TC", Consolas, ui-monospace, SFMono-Regular, Menlo, monospace',
  system: '-apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft JhengHei UI", "Microsoft JhengHei", sans-serif',
};

export default function App() {
  const [workspaceReady, setWorkspaceReady] = useState(false);

  // Core local workspace collections (IndexedDB)
  const [notebooks, setNotebooks] = useState<Notebook[]>([]);
  const [cases, setCases] = useState<CaseRecord[]>([]);
  const [tasks, setTasks] = useState<CaseTask[]>([]);
  const [links, setLinks] = useState<CaseLink[]>([]);
  const [media, setMedia] = useState<CaseMedia[]>([]);

  // Navigation & filter state
  const [viewMode, setViewMode] = useState<ViewMode>('pending');
  const [selectedNotebookId, setSelectedNotebookId] = useState<string | 'all'>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('updatedDesc');
  const [selectedCaseId, setSelectedCaseId] = useState<string | null>(null);

  // Mobile responsive state
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mobileShowEditor, setMobileShowEditor] = useState(false);

  // Desktop resizable & stackable layout state
  interface WorkspaceLayout {
    leftMode: 'columns' | 'stacked';
    leftHidden: boolean;
    sidebarHidden: boolean;
    sidebarWidth: number;
    listWidth: number;
    leftStackWidth: number;
    topHeightPercent: number;
  }

  const DEFAULT_LAYOUT: WorkspaceLayout = {
    leftMode: 'columns',
    leftHidden: false,
    sidebarHidden: false,
    sidebarWidth: 248,
    listWidth: 360,
    leftStackWidth: 340,
    topHeightPercent: 42,
  };

  const [layout, setLayout] = useState<WorkspaceLayout>(() => {
    try {
      const raw = localStorage.getItem('casenote_layout_v1');
      if (raw) {
        return { ...DEFAULT_LAYOUT, ...JSON.parse(raw) };
      }
    } catch {
      // Ignore storage read errors
    }
    return DEFAULT_LAYOUT;
  });

  useEffect(() => {
    try {
      localStorage.setItem('casenote_layout_v1', JSON.stringify(layout));
    } catch {
      // Ignore storage write errors
    }
  }, [layout]);

  const leftStackRef = useRef<HTMLDivElement | null>(null);

  // User appearance & local storage preferences
  const [preferences, setPreferences] = useState<UserPreferences>(() => {
    try {
      const raw = localStorage.getItem('casenote_prefs_v1');
      if (raw) {
        return { ...DEFAULT_PREFERENCES, ...JSON.parse(raw) };
      }
    } catch {
      // Ignore storage read errors
    }
    return DEFAULT_PREFERENCES;
  });

  useEffect(() => {
    try {
      localStorage.setItem('casenote_prefs_v1', JSON.stringify(preferences));
    } catch {
      // Ignore storage write errors
    }
    const root = document.documentElement;
    root.setAttribute('data-theme', preferences.themeMode);
    root.setAttribute('data-accent', preferences.accentColor);
    root.classList.toggle('dark', preferences.themeMode === 'dark');
    root.style.setProperty('--cn-editor-font', FONT_CSS_MAP[preferences.fontFamily]);
    root.style.setProperty('--cn-editor-size', `${preferences.fontSize}px`);
    root.style.setProperty('--cn-editor-leading', String(preferences.lineHeight));
  }, [preferences]);

  // Local FS directory handles (persisted in IndexedDB)
  const [dataDirHandle, setDataDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [backupDirHandle, setBackupDirHandle] = useState<FileSystemDirectoryHandle | null>(null);

  useEffect(() => {
    void loadDirectoryHandle('data').then(setDataDirHandle);
    void loadDirectoryHandle('backup').then(setBackupDirHandle);
  }, []);

  // Modals
  const [notebookModalOpen, setNotebookModalOpen] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<Notebook | null>(null);
  const [deletingNotebook, setDeletingNotebook] = useState<Notebook | null>(null);
  const [deletingCase, setDeletingCase] = useState<CaseRecord | null>(null);
  const [movingTask, setMovingTask] = useState<CaseTask | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [lightboxMedia, setLightboxMedia] = useState<CaseMedia | null>(null);
  const [seeding, setSeeding] = useState(false);

  const reloadWorkspace = useCallback(async () => {
    const snap = await loadWorkspaceSnapshot();
    setNotebooks(snap.notebooks);
    setCases(snap.cases);
    setTasks(snap.tasks);
    setLinks(snap.links);
    setMedia(snap.media);
  }, []);

  // Initial local workspace load (no login required)
  useEffect(() => {
    let active = true;
    void reloadWorkspace().finally(() => {
      if (active) setWorkspaceReady(true);
    });
    return () => {
      active = false;
    };
  }, [reloadWorkspace]);

  // Group tasks, links & media by case
  const tasksByCase = useMemo(() => {
    const map: Record<string, CaseTask[]> = {};
    for (const t of tasks) {
      if (!map[t.caseId]) map[t.caseId] = [];
      map[t.caseId].push(t);
    }
    return map;
  }, [tasks]);

  const linksByCase = useMemo(() => {
    const map: Record<string, CaseLink[]> = {};
    for (const l of links) {
      if (!map[l.caseId]) map[l.caseId] = [];
      map[l.caseId].push(l);
    }
    return map;
  }, [links]);

  const mediaByCase = useMemo(() => {
    const map: Record<string, CaseMedia[]> = {};
    for (const m of media) {
      if (!map[m.caseId]) map[m.caseId] = [];
      map[m.caseId].push(m);
    }
    for (const key of Object.keys(map)) {
      map[key].sort(
        (a, b) => getTimestampMillis(a.createdAt) - getTimestampMillis(b.createdAt)
      );
    }
    return map;
  }, [media]);

  const activeCaseMedia = useMemo(
    () => (selectedCaseId ? mediaByCase[selectedCaseId] ?? [] : []),
    [mediaByCase, selectedCaseId]
  );

  // Auto-sync workspace JSON to bound local Data folder when enabled
  useEffect(() => {
    if (!workspaceReady || !preferences.autoLocalDataSync || !dataDirHandle) return;
    if (notebooks.length === 0 && cases.length === 0) return;

    const timer = window.setTimeout(() => {
      const json = buildFullWorkspaceBackupJson(
        notebooks,
        cases,
        tasksByCase,
        linksByCase,
        mediaByCase
      );
      void writeFileToDirectory(dataDirHandle, 'casenote-data.json', json).catch(() => {
        // Permission may require a user gesture in Settings; avoid noisy runtime errors
      });
    }, 2000);

    return () => window.clearTimeout(timer);
  }, [
    workspaceReady,
    preferences.autoLocalDataSync,
    dataDirHandle,
    notebooks,
    cases,
    tasksByCase,
    linksByCase,
    mediaByCase,
  ]);

  // Sidebar & Tag aggregations
  const counts = useMemo(() => {
    let pending = 0;
    let priority = 0;
    let archived = 0;
    const byNotebook: Record<string, number> = {};

    for (const c of cases) {
      if (c.status === 'pending') {
        pending += 1;
        if (c.priority === 'high') priority += 1;
      } else {
        archived += 1;
      }
      if (viewMode === 'archived') {
        if (c.status === 'archived') {
          byNotebook[c.notebookId] = (byNotebook[c.notebookId] ?? 0) + 1;
        }
      } else if (viewMode === 'all') {
        byNotebook[c.notebookId] = (byNotebook[c.notebookId] ?? 0) + 1;
      } else {
        if (c.status === 'pending') {
          byNotebook[c.notebookId] = (byNotebook[c.notebookId] ?? 0) + 1;
        }
      }
    }

    return {
      pending,
      priority,
      archived,
      all: cases.length,
      byNotebook,
    };
  }, [cases, viewMode]);

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cases) {
      for (const t of c.tags) {
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-Hant'));
  }, [cases]);

  // Filtered & sorted case list
  const filteredCases = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = cases.filter((c) => {
      if (viewMode === 'pending' && c.status !== 'pending') return false;
      if (viewMode === 'priority' && (c.status !== 'pending' || c.priority !== 'high')) {
        return false;
      }
      if (viewMode === 'archived' && c.status !== 'archived') return false;

      if (selectedNotebookId !== 'all' && c.notebookId !== selectedNotebookId) {
        return false;
      }

      if (selectedTag && !c.tags.includes(selectedTag)) {
        return false;
      }

      if (q) {
        const cTasks = tasksByCase[c.id] ?? [];
        const cLinks = linksByCase[c.id] ?? [];
        const haystack = [
          c.caseCode,
          c.title,
          c.customerIssue ?? '',
          c.content,
          ...c.tags,
          ...cTasks.map((t) => t.title),
          ...cLinks.map((l) => `${l.label} ${l.url}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    list.sort((a, b) => {
      if (sortMode === 'priorityFirst') {
        if (a.priority !== b.priority) {
          return a.priority === 'high' ? -1 : 1;
        }
      }
      if (sortMode === 'createdDesc') {
        return getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt);
      }
      return getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt);
    });

    return list;
  }, [
    cases,
    viewMode,
    selectedNotebookId,
    selectedTag,
    searchQuery,
    sortMode,
    tasksByCase,
    linksByCase,
  ]);

  // Keep selectedCaseId coherent
  const selectedCase = useMemo(
    () => cases.find((c) => c.id === selectedCaseId) ?? null,
    [cases, selectedCaseId]
  );

  useEffect(() => {
    if (filteredCases.length > 0 && (!selectedCaseId || !cases.some((c) => c.id === selectedCaseId))) {
      setSelectedCaseId(filteredCases[0].id);
    }
  }, [filteredCases, selectedCaseId, cases]);

  if (!workspaceReady) {
    return (
      <div className="min-h-screen cn-bg flex items-center justify-center text-sm cn-text-muted">
        正在載入案卷工作區...
      </div>
    );
  }

  const handleCreateNewCase = async () => {
    let targetNotebookId = selectedNotebookId !== 'all' ? selectedNotebookId : notebooks[0]?.id;
    if (!targetNotebookId) {
      const nb = await createNotebook({
        name: '預設記事本',
        description: '一般立案案件與日常筆記',
        color: 'cobalt',
        sortOrder: 1,
      });
      targetNotebookId = nb.id;
    }

    const year = new Date().getFullYear();
    const nextNum = String(cases.length + 1).padStart(3, '0');
    const created = await createCase({
      notebookId: targetNotebookId,
      caseCode: `CASE-${year}-${nextNum}`,
      title: '',
      customerIssue: '',
      content: '',
      priority: viewMode === 'priority' ? 'high' : 'normal',
      tags: selectedTag ? [selectedTag] : [],
    });

    await reloadWorkspace();
    if (viewMode === 'archived') {
      setViewMode('pending');
    }
    setSelectedCaseId(created.id);
    setMobileShowEditor(true);
  };

  const handleSaveNotebookModal = async (data: {
    name: string;
    description: string;
    color: NotebookColor;
  }) => {
    if (editingNotebook) {
      await updateNotebook(editingNotebook.id, data);
    } else {
      const nextSort = (notebooks[notebooks.length - 1]?.sortOrder ?? 0) + 1;
      const nb = await createNotebook({ ...data, sortOrder: nextSort });
      setSelectedNotebookId(nb.id);
    }
    await reloadWorkspace();
  };

  const selectedNotebookName =
    selectedNotebookId === 'all'
      ? '全部記事本'
      : notebooks.find((n) => n.id === selectedNotebookId)?.name ?? '記事本';

  return (
    <div className="h-screen flex flex-col cn-bg overflow-hidden">
      {/* Top Bar Contract: Brand — Search & Quick Status — Primary Actions */}
      <header className="h-14 shrink-0 cn-surface border-b cn-border px-4 lg:px-5 flex items-center justify-between gap-3 lg:gap-6">
        {/* Zone 1: Wordmark */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(true)}
            className="lg:hidden p-1.5 -ml-1.5 rounded-md cn-text-secondary hover:cn-text cursor-pointer"
            aria-label="開啟導覽選單"
          >
            <Menu className="w-5 h-5" />
          </button>
          <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
            <span className="w-7 h-7 rounded-md cn-accent-bg text-white flex items-center justify-center">
              <BookOpen className="w-4 h-4" />
            </span>
            <span className="text-base font-bold tracking-tight cn-text">
              案卷筆記
            </span>
          </div>
        </div>

        {/* Zone 2: Live Search + Quick Status Segmented Tabs */}
        <div className="flex-1 max-w-xl flex items-center gap-2.5 min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 cn-text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜尋立案主旨、編號、內容、標籤或任務..."
              className="w-full pl-9 pr-8 py-1.5 text-sm cn-surface-alt cn-text placeholder:cn-text-muted border cn-border rounded-lg focus:cn-surface focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 cn-text-muted hover:cn-text cursor-pointer"
                aria-label="清除搜尋"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="hidden md:flex items-center gap-1 p-0.5 cn-surface-alt border cn-border rounded-lg shrink-0">
            {(
              [
                { id: 'pending', label: '未處理' },
                { id: 'priority', label: '重點' },
                { id: 'archived', label: '已歸檔' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setViewMode(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === tab.id
                    ? 'cn-surface cn-text shadow-xs'
                    : 'cn-text-muted hover:cn-text'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Zone 3: Desktop Layout Controls + Import/Export/Settings + Primary CTA */}
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Desktop 3-Pane / Stacked / Hide Controls */}
          <div className="hidden xl:flex items-center gap-1.5 mr-1">
            {layout.leftMode === 'columns' && layout.sidebarHidden && !layout.leftHidden && (
              <button
                type="button"
                onClick={() => setLayout((prev) => ({ ...prev, sidebarHidden: false }))}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium cn-accent-soft rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="展開導覽側欄"
              >
                <PanelLeftOpen className="w-3.5 h-3.5" />
                導覽
              </button>
            )}

            <div
              className="flex items-center gap-0.5 p-0.5 cn-surface-alt border cn-border rounded-lg"
              role="group"
              aria-label="左側欄排版模式"
            >
              <button
                type="button"
                onClick={() =>
                  setLayout((prev) => ({
                    ...prev,
                    leftMode: 'columns',
                    leftHidden: false,
                  }))
                }
                title="三欄左右並排"
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  !layout.leftHidden && layout.leftMode === 'columns'
                    ? 'cn-surface cn-text shadow-xs'
                    : 'cn-text-muted hover:cn-text'
                }`}
              >
                <Columns3 className="w-3.5 h-3.5" />
                並排
              </button>
              <button
                type="button"
                onClick={() =>
                  setLayout((prev) => ({
                    ...prev,
                    leftMode: 'stacked',
                    leftHidden: false,
                    sidebarHidden: false,
                  }))
                }
                title="左側兩欄上下堆疊，放大右側編輯區"
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  !layout.leftHidden && layout.leftMode === 'stacked'
                    ? 'cn-surface cn-text shadow-xs'
                    : 'cn-text-muted hover:cn-text'
                }`}
              >
                <LayoutPanelLeft className="w-3.5 h-3.5" />
                上下
              </button>
            </div>

            <button
              type="button"
              onClick={() =>
                setLayout((prev) => ({ ...prev, leftHidden: !prev.leftHidden }))
              }
              title={layout.leftHidden ? '展開左側欄' : '隱藏左側欄以專注編輯'}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                layout.leftHidden
                  ? 'cn-accent-soft border-current'
                  : 'cn-surface cn-border cn-text-secondary hover:opacity-90'
              }`}
            >
              {layout.leftHidden ? (
                <>
                  <PanelLeftOpen className="w-3.5 h-3.5" />
                  展開左欄
                </>
              ) : (
                <>
                  <PanelLeftClose className="w-3.5 h-3.5" />
                  隱藏左欄
                </>
              )}
            </button>
          </div>

          <button
            type="button"
            onClick={() => setImportModalOpen(true)}
            title="匯入 JSON / CSV / Markdown 案件資料"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium cn-text-secondary cn-surface border cn-border hover:opacity-90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">匯入</span>
          </button>

          <button
            type="button"
            onClick={() => setExportModalOpen(true)}
            title="匯出案件紀錄"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium cn-text-secondary cn-surface border cn-border hover:opacity-90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">匯出</span>
          </button>

          <button
            type="button"
            onClick={() => setSettingsModalOpen(true)}
            title="字體、大小、情境色調與本機資料/備份路徑設定"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium cn-text-secondary cn-surface border cn-border hover:opacity-90 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Settings className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">設定</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCreateNewCase()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FilePlus2 className="w-3.5 h-3.5" />
            <span>新增案件</span>
          </button>
        </div>
      </header>

      {/* Main Resizable 3-Pane / Stacked-Left Workspace */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Stacked Left Mode (Desktop: Left column stacked top/bottom; Mobile: behaves cleanly) */}
        {layout.leftMode === 'stacked' ? (
          <>
            <div
              ref={leftStackRef}
              style={{ '--stack-w': `${layout.leftStackWidth}px` } as CSSProperties}
              className={`${
                layout.leftHidden
                  ? mobileShowEditor
                    ? 'hidden'
                    : 'flex lg:hidden'
                  : mobileShowEditor
                  ? 'hidden lg:flex'
                  : 'flex'
              } w-full lg:w-[var(--stack-w)] shrink-0 h-full flex-col min-w-0`}
            >
              {/* Top Half: Sidebar (on desktop) + mobile drawer */}
              <div
                style={{ '--top-h': `${layout.topHeightPercent}%` } as CSSProperties}
                className="lg:h-[var(--top-h)] shrink-0 overflow-hidden"
              >
                <Sidebar
                  notebooks={notebooks}
                  selectedNotebookId={selectedNotebookId}
                  onSelectNotebook={setSelectedNotebookId}
                  viewMode={viewMode}
                  onSelectViewMode={setViewMode}
                  selectedTag={selectedTag}
                  onSelectTag={setSelectedTag}
                  allTags={allTags}
                  counts={counts}
                  onNewNotebook={() => {
                    setEditingNotebook(null);
                    setNotebookModalOpen(true);
                  }}
                  onEditNotebook={(nb) => {
                    setEditingNotebook(nb);
                    setNotebookModalOpen(true);
                  }}
                  onDeleteNotebook={(nb) => setDeletingNotebook(nb)}
                  mobileOpen={mobileSidebarOpen}
                  onCloseMobile={() => setMobileSidebarOpen(false)}
                />
              </div>

              <ResizeHandle
                direction="vertical"
                ariaLabel="調整上下窗格高度"
                onDragDelta={(delta) => {
                  const containerH = leftStackRef.current?.clientHeight || 640;
                  const deltaPct = (delta / containerH) * 100;
                  setLayout((prev) => ({
                    ...prev,
                    topHeightPercent: Math.max(22, Math.min(78, prev.topHeightPercent + deltaPct)),
                  }));
                }}
              />

              {/* Bottom Half: Case List */}
              <div className="flex-1 min-h-0 overflow-hidden">
                <CaseListPane
                  cases={filteredCases}
                  notebooks={notebooks}
                  tasksByCase={tasksByCase}
                  selectedCaseId={selectedCaseId}
                  onSelectCase={(id) => {
                    setSelectedCaseId(id);
                    setMobileShowEditor(true);
                  }}
                  sortMode={sortMode}
                  onChangeSortMode={setSortMode}
                  viewMode={viewMode}
                  selectedNotebookName={selectedNotebookName}
                  selectedTag={selectedTag}
                  searchQuery={searchQuery}
                  onCreateCase={() => void handleCreateNewCase()}
                  totalCasesInWorkspace={cases.length}
                  seeding={seeding}
                  onSeedStarter={async () => {
                    setSeeding(true);
                    try {
                      await seedStarterWorkspace();
                      await reloadWorkspace();
                    } finally {
                      setSeeding(false);
                    }
                  }}
                  onQuickTogglePriority={async (c) => {
                    const next: CasePriority = c.priority === 'high' ? 'normal' : 'high';
                    await toggleCasePriority(c.id, next);
                    await reloadWorkspace();
                  }}
                  onQuickArchiveToggle={async (c) => {
                    if (c.status === 'archived') {
                      await reopenCase(c.id);
                    } else {
                      await archiveCase(c.id);
                    }
                    await reloadWorkspace();
                  }}
                  onQuickMoveNotebook={async (c, targetNbId) => {
                    if (c.notebookId === targetNbId) return;
                    await moveCaseToNotebook(c.id, targetNbId);
                    await reloadWorkspace();
                  }}
                />
              </div>
            </div>

            {!layout.leftHidden && (
              <ResizeHandle
                direction="horizontal"
                ariaLabel="調整左側欄與編輯區寬度"
                onDragDelta={(delta) =>
                  setLayout((prev) => ({
                    ...prev,
                    leftStackWidth: Math.max(260, Math.min(580, prev.leftStackWidth + delta)),
                  }))
                }
              />
            )}
          </>
        ) : (
          /* Standard 3-Column Side-by-Side Mode */
          <>
            {/* Pane 1: Sidebar */}
            <div
              style={{ '--sb-w': `${layout.sidebarWidth}px` } as CSSProperties}
              className={`${
                layout.leftHidden || layout.sidebarHidden
                  ? 'lg:hidden'
                  : 'lg:block lg:w-[var(--sb-w)] shrink-0 h-full'
              }`}
            >
              <Sidebar
                notebooks={notebooks}
                selectedNotebookId={selectedNotebookId}
                onSelectNotebook={setSelectedNotebookId}
                viewMode={viewMode}
                onSelectViewMode={setViewMode}
                selectedTag={selectedTag}
                onSelectTag={setSelectedTag}
                allTags={allTags}
                counts={counts}
                onNewNotebook={() => {
                  setEditingNotebook(null);
                  setNotebookModalOpen(true);
                }}
                onEditNotebook={(nb) => {
                  setEditingNotebook(nb);
                  setNotebookModalOpen(true);
                }}
                onDeleteNotebook={(nb) => setDeletingNotebook(nb)}
                mobileOpen={mobileSidebarOpen}
                onCloseMobile={() => setMobileSidebarOpen(false)}
                onCollapseDesktop={() =>
                  setLayout((prev) => ({ ...prev, sidebarHidden: true }))
                }
              />
            </div>

            {!layout.leftHidden && !layout.sidebarHidden && (
              <ResizeHandle
                direction="horizontal"
                ariaLabel="調整導覽欄寬度"
                onDragDelta={(delta) =>
                  setLayout((prev) => ({
                    ...prev,
                    sidebarWidth: Math.max(180, Math.min(420, prev.sidebarWidth + delta)),
                  }))
                }
              />
            )}

            {/* Pane 2: Case List */}
            <div
              style={{ '--list-w': `${layout.listWidth}px` } as CSSProperties}
              className={`${
                layout.leftHidden
                  ? mobileShowEditor
                    ? 'hidden'
                    : 'flex flex-1 lg:hidden'
                  : mobileShowEditor
                  ? 'hidden lg:flex lg:flex-none lg:w-[var(--list-w)]'
                  : 'flex flex-1 lg:flex-none lg:w-[var(--list-w)]'
              } min-w-0 shrink-0 h-full`}
            >
              <CaseListPane
                cases={filteredCases}
                notebooks={notebooks}
                tasksByCase={tasksByCase}
                selectedCaseId={selectedCaseId}
                onSelectCase={(id) => {
                  setSelectedCaseId(id);
                  setMobileShowEditor(true);
                }}
                sortMode={sortMode}
                onChangeSortMode={setSortMode}
                viewMode={viewMode}
                selectedNotebookName={selectedNotebookName}
                selectedTag={selectedTag}
                searchQuery={searchQuery}
                onCreateCase={() => void handleCreateNewCase()}
                totalCasesInWorkspace={cases.length}
                seeding={seeding}
                onSeedStarter={async () => {
                  setSeeding(true);
                  try {
                    await seedStarterWorkspace();
                    await reloadWorkspace();
                  } finally {
                    setSeeding(false);
                  }
                }}
                onQuickTogglePriority={async (c) => {
                  const next: CasePriority = c.priority === 'high' ? 'normal' : 'high';
                  await toggleCasePriority(c.id, next);
                  await reloadWorkspace();
                }}
                onQuickArchiveToggle={async (c) => {
                  if (c.status === 'archived') {
                    await reopenCase(c.id);
                  } else {
                    await archiveCase(c.id);
                  }
                  await reloadWorkspace();
                }}
                onQuickMoveNotebook={async (c, targetNbId) => {
                  if (c.notebookId === targetNbId) return;
                  await moveCaseToNotebook(c.id, targetNbId);
                  await reloadWorkspace();
                }}
              />
            </div>

            {!layout.leftHidden && (
              <ResizeHandle
                direction="horizontal"
                ariaLabel="調整案件列表與編輯區寬度"
                onDragDelta={(delta) =>
                  setLayout((prev) => ({
                    ...prev,
                    listWidth: Math.max(260, Math.min(580, prev.listWidth + delta)),
                  }))
                }
              />
            )}
          </>
        )}

        {/* Pane 3: Case Editor */}
        <div
          className={`flex-1 min-w-0 h-full ${
            mobileShowEditor ? 'flex' : 'hidden lg:flex'
          }`}
        >
          <CaseEditorPane
            selectedCase={selectedCase}
            notebooks={notebooks}
            tasks={selectedCase ? tasksByCase[selectedCase.id] ?? [] : []}
            links={selectedCase ? linksByCase[selectedCase.id] ?? [] : []}
            mediaList={activeCaseMedia}
            existingTags={allTags.map((t) => t.tag)}
            onBackMobile={() => setMobileShowEditor(false)}
            onSaveCase={async (caseId, payload) => {
              await updateCaseDetails(caseId, payload);
              await reloadWorkspace();
            }}
            onMoveNotebook={async (caseId, notebookId) => {
              await moveCaseToNotebook(caseId, notebookId);
              await reloadWorkspace();
            }}
            onArchiveCase={async (caseId) => {
              await archiveCase(caseId);
              await reloadWorkspace();
            }}
            onReopenCase={async (caseId) => {
              await reopenCase(caseId);
              await reloadWorkspace();
            }}
            onDeleteCase={(c) => setDeletingCase(c)}
            onExportSingleCase={() => setExportModalOpen(true)}
            onAddTask={async (caseId, taskTitle) => {
              const currentTasks = tasksByCase[caseId] ?? [];
              const maxSort = currentTasks.reduce((m, t) => Math.max(m, t.sortOrder), 0);
              await createTask({ caseId, title: taskTitle, sortOrder: maxSort + 10 });
              await reloadWorkspace();
            }}
            onToggleTask={async (taskId, completed) => {
              await toggleTaskCompleted(taskId, completed);
              await reloadWorkspace();
            }}
            onUpdateTaskTitle={async (taskId, taskTitle) => {
              await updateTaskTitle(taskId, taskTitle);
              await reloadWorkspace();
            }}
            onSwapTaskOrder={async (taskA, taskB) => {
              await swapTaskOrder(taskA, taskB);
              await reloadWorkspace();
            }}
            onOpenMoveTaskModal={(task) => setMovingTask(task)}
            onDeleteTask={async (taskId) => {
              await deleteTask(taskId);
              await reloadWorkspace();
            }}
            onAddLink={async (caseId, label, url) => {
              await createCaseLink({ caseId, label, url });
              await reloadWorkspace();
            }}
            onDeleteLink={async (linkId) => {
              await deleteCaseLink(linkId);
              await reloadWorkspace();
            }}
            onAddMedia={async (caseId, caption, src) => {
              await createCaseMedia({ caseId, caption, src });
              await reloadWorkspace();
            }}
            onOpenLightbox={(m) => setLightboxMedia(m)}
            onDeleteMedia={async (mediaId) => {
              await deleteCaseMedia(mediaId);
              await reloadWorkspace();
            }}
          />
        </div>
      </div>

      {/* Modals */}
      <NotebookModal
        open={notebookModalOpen}
        initial={editingNotebook}
        onClose={() => {
          setNotebookModalOpen(false);
          setEditingNotebook(null);
        }}
        onSave={handleSaveNotebookModal}
      />

      <DeleteNotebookModal
        notebook={deletingNotebook}
        otherNotebooks={notebooks.filter((n) => n.id !== deletingNotebook?.id)}
        caseCount={
          deletingNotebook
            ? cases.filter((c) => c.notebookId === deletingNotebook.id).length
            : 0
        }
        onClose={() => setDeletingNotebook(null)}
        onConfirm={async (targetNbId) => {
          if (!deletingNotebook) return;
          await deleteNotebookAndHandleCases(deletingNotebook.id, targetNbId);
          if (selectedNotebookId === deletingNotebook.id) {
            setSelectedNotebookId('all');
          }
          await reloadWorkspace();
        }}
      />

      <ConfirmDeleteModal
        open={deletingCase !== null}
        title="刪除立案案件"
        description={`確定要刪除案件「${deletingCase?.title ?? ''}」嗎？連同該案件底下的任務、連結與附圖都將永久刪除。`}
        onClose={() => setDeletingCase(null)}
        onConfirm={async () => {
          if (!deletingCase) return;
          const deletedId = deletingCase.id;
          await deleteCaseCascade(deletedId);
          if (selectedCaseId === deletedId) {
            setSelectedCaseId(null);
            setMobileShowEditor(false);
          }
          await reloadWorkspace();
        }}
      />

      <MoveTaskModal
        task={movingTask}
        cases={cases}
        notebooks={notebooks}
        onClose={() => setMovingTask(null)}
        onMove={async (targetCaseId) => {
          if (!movingTask) return;
          const targetTasks = tasksByCase[targetCaseId] ?? [];
          const maxSort = targetTasks.reduce((m, t) => Math.max(m, t.sortOrder), 0);
          await moveTaskToCase(movingTask.id, targetCaseId, maxSort + 10);
          await reloadWorkspace();
        }}
      />

      <ExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        selectedCase={selectedCase}
        filteredCases={filteredCases}
        allCases={cases}
        notebooks={notebooks}
        tasksByCase={tasksByCase}
        linksByCase={linksByCase}
        mediaByCase={mediaByCase}
      />

      <ImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        notebooks={notebooks}
        onConfirmImport={async (bundle, options) => {
          const res = await importWorkspaceBundle(bundle, {
            existingNotebooks: notebooks,
            existingCases: cases,
            fallbackNotebookId: options.fallbackNotebookId,
            skipDuplicateCodes: options.skipDuplicateCodes,
          });
          await reloadWorkspace();
          return res;
        }}
      />

      <SettingsModal
        open={settingsModalOpen}
        onClose={() => setSettingsModalOpen(false)}
        preferences={preferences}
        onUpdatePreferences={setPreferences}
        dataDirHandle={dataDirHandle}
        backupDirHandle={backupDirHandle}
        onChangeDataDirHandle={setDataDirHandle}
        onChangeBackupDirHandle={setBackupDirHandle}
        notebooks={notebooks}
        cases={cases}
        tasksByCase={tasksByCase}
        linksByCase={linksByCase}
        mediaByCase={mediaByCase}
        onRestoreBackupJson={async (jsonText) => {
          const bundle = parseImportFile('snapshot.json', jsonText);
          await importWorkspaceBundle(bundle, {
            existingNotebooks: notebooks,
            existingCases: cases,
            fallbackNotebookId: notebooks[0]?.id ?? null,
            skipDuplicateCodes: true,
          });
          await reloadWorkspace();
        }}
      />

      <ImageLightboxModal
        media={lightboxMedia}
        onClose={() => setLightboxMedia(null)}
        onUpdateCaption={async (mediaId, caption) => {
          await updateCaseMediaCaption(mediaId, caption);
          setLightboxMedia((prev) => (prev ? { ...prev, caption } : null));
          await reloadWorkspace();
        }}
        onDelete={async (mediaId) => {
          await deleteCaseMedia(mediaId);
          await reloadWorkspace();
        }}
      />
    </div>
  );
}
