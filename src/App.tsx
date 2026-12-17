import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  BookOpen,
  Columns3,
  Download,
  FilePlus2,
  ListTree,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  archiveCase,
  createCase,
  createNotebook,
  createTask,
  deleteCaseCascade,
  deleteNotebookAndHandleCases,
  deleteTask,
  emptyTrashCascade,
  importWorkspaceBundle,
  loadWorkspaceSnapshot,
  migrateAttachmentsIntoContent,
  addRelatedCases,
  setCasePinned,
  removeRelatedCase,
  moveCaseToNotebook,
  moveCaseToTrash,
  moveTaskToCase,
  reopenCase,
  restoreCaseFromTrash,
  seedStarterWorkspace,
  swapTaskOrder,
  toggleCasePriority,
  toggleTaskCompleted,
  updateCaseDetails,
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
  type NotebookSortMode,
  type SortMode,
  type UserPreferences,
  type ViewMode,
} from './types';
import { Sidebar } from './components/Sidebar';
import { CaseListPane } from './components/CaseListPane';
import { ResizeHandle } from './components/ResizeHandle';
import { CaseEditorPane } from './components/CaseEditorPane';
import { CaseTreePane } from './components/CaseTreePane';
import {
  ConfirmDeleteModal,
  DeleteNotebookModal,
  ExportModal,
  MoveTaskModal,
  NotebookModal,
} from './components/Modals';
import { SettingsModal } from './components/SettingsModal';
import { ImportModal } from './components/ImportModal';
import { getTimestampMillis } from './utils/exportCases';
import { parseImportFile } from './utils/importCases';
import {
  buildFullWorkspaceBackupJson,
  checkLocalBridge,
  clearLiveDraft,
  loadDirectoryHandle,
  loadLiveDraft,
  queryDirectoryPermission,
  readViaLocalBridge,
  saveLocalBackupSnapshot,
  writeFileToDirectory,
  writeViaLocalBridge,
  type LocalBridgeStatus,
} from './utils/localFsSync';
import { APP_VERSION } from './version';
import { NOTEBOOK_SORT_LABEL, SORT_MODE_LABEL } from './types';

/**
 * Name order like Windows Explorer: numbers (by value), then letters A→Z
 * (case-insensitive), then Chinese (by the zh-Hant collation).
 */
const RECENT_MAX = 10;
const EN_COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const ZH_COLLATOR = new Intl.Collator('zh-Hant', { numeric: true, sensitivity: 'base' });
const startsWithCjk = (s: string) => /^[\u2E80-\u9FFF\uF900-\uFAFF]/.test(s);
const NAME_COLLATOR = {
  compare(a: string, b: string): number {
    const ca = startsWithCjk(a);
    const cb = startsWithCjk(b);
    if (ca !== cb) return ca ? 1 : -1;
    return (ca ? ZH_COLLATOR : EN_COLLATOR).compare(a, b);
  },
};
import { contentToPlainText } from './utils/richContent';
import { getDesktopApi } from './desktop/desktopApi';

const desktopApi = getDesktopApi();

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
  const [sortPrefs, setSortPrefs] = useState<{ cases: SortMode; notebooks: NotebookSortMode }>(() => {
    const fallback = { cases: 'updatedDesc' as SortMode, notebooks: 'manual' as NotebookSortMode };
    try {
      const raw = localStorage.getItem('casenote_sort_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          cases: parsed.cases in SORT_MODE_LABEL ? parsed.cases : fallback.cases,
          notebooks: parsed.notebooks in NOTEBOOK_SORT_LABEL ? parsed.notebooks : fallback.notebooks,
        };
      }
    } catch {
      // Ignore storage read errors
    }
    return fallback;
  });
  useEffect(() => {
    try {
      localStorage.setItem('casenote_sort_v1', JSON.stringify(sortPrefs));
    } catch {
      // Ignore storage write errors
    }
  }, [sortPrefs]);
  const sortMode = sortPrefs.cases;
  const notebookSortMode = sortPrefs.notebooks;
  const setSortMode = useCallback(
    (mode: SortMode) => setSortPrefs((p) => ({ ...p, cases: mode })),
    []
  );
  const setNotebookSortMode = useCallback(
    (mode: NotebookSortMode) => setSortPrefs((p) => ({ ...p, notebooks: mode })),
    []
  );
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

  // Local FS directory handles (persisted in IndexedDB) & local bridge status
  const [dataDirHandle, setDataDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [backupDirHandle, setBackupDirHandle] = useState<FileSystemDirectoryHandle | null>(null);
  const [localBridge, setLocalBridge] = useState<LocalBridgeStatus>({
    available: false,
    appDir: '',
    defaultDataDir: '',
    defaultBackupDir: '',
  });
  const [bridgeChecked, setBridgeChecked] = useState(false);
  const [lastDataSyncMsg, setLastDataSyncMsg] = useState<string | null>(null);
  const [lastBackupSyncMsg, setLastBackupSyncMsg] = useState<string | null>(null);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);

  useEffect(() => {
    void loadDirectoryHandle('data').then(setDataDirHandle);
    void loadDirectoryHandle('backup').then(setBackupDirHandle);
  }, []);

  useEffect(() => {
    let active = true;
    void checkLocalBridge()
      .then((bridge) => {
        if (!active || !bridge.available) return;
        setLocalBridge(bridge);
        setPreferences((prev) => {
          const prevData = prev.dataPathHint.trim();
          const prevBackup = prev.backupPathHint.trim();
          const isOldDistData = /[\\/]dist[\\/]CaseNoteData$/i.test(prevData);
          const isOldDistBackup = /[\\/]dist[\\/]CaseNoteBackup$/i.test(prevBackup);
          const nextData =
            !prevData || (isOldDistData && bridge.defaultDataDir)
              ? bridge.defaultDataDir
              : prev.dataPathHint;
          const nextBackup =
            !prevBackup || (isOldDistBackup && bridge.defaultBackupDir)
              ? bridge.defaultBackupDir
              : prev.backupPathHint;
          if (nextData === prev.dataPathHint && nextBackup === prev.backupPathHint) {
            return prev;
          }
          return {
            ...prev,
            dataPathHint: nextData,
            backupPathHint: nextBackup,
          };
        });
      })
      .finally(() => {
        if (active) setBridgeChecked(true);
      });
    return () => {
      active = false;
    };
  }, []);

  // Modals
  const [notebookModalOpen, setNotebookModalOpen] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<Notebook | null>(null);
  const [deletingNotebook, setDeletingNotebook] = useState<Notebook | null>(null);
  const [deletingCase, setDeletingCase] = useState<CaseRecord | null>(null);
  const [emptyTrashConfirmOpen, setEmptyTrashConfirmOpen] = useState(false);
  const [trashToast, setTrashToast] = useState<{ caseId: string; title: string } | null>(null);
  const trashToastTimerRef = useRef<number | null>(null);
  const [movingTask, setMovingTask] = useState<CaseTask | null>(null);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const reloadWorkspace = useCallback(async () => {
    const snap = await migrateAttachmentsIntoContent(await loadWorkspaceSnapshot());
    setNotebooks(snap.notebooks);
    setCases(snap.cases);
    setTasks(snap.tasks);
    setLinks(snap.links);
    setMedia(snap.media);
  }, []);

  // Initial local workspace load + crash-recovery draft check (no login required)
  useEffect(() => {
    let active = true;
    const init = async () => {
      try {
        let finalSnap = await loadWorkspaceSnapshot();
        const draft = loadLiveDraft();
        if (draft) {
          const target = finalSnap.cases.find(
            (c) => c.id === draft.caseId && c.status !== 'trashed'
          );
          // Only recover a draft that was edited from the version still stored:
          // if the case was saved after the draft was taken, the draft is stale.
          const draftDiffers =
            target !== undefined &&
            (draft.title !== target.title ||
              draft.customerIssue !== (target.customerIssue ?? '') ||
              draft.content !== target.content ||
              draft.caseCode !== target.caseCode ||
              draft.priority !== target.priority ||
              JSON.stringify(draft.tags) !== JSON.stringify(target.tags));
          if (
            target &&
            draftDiffers &&
            draft.baseUpdatedAt !== undefined &&
            draft.baseUpdatedAt === getTimestampMillis(target.updatedAt)
          ) {
            await updateCaseDetails(draft.caseId, {
              title: draft.title,
              customerIssue: draft.customerIssue,
              caseCode: draft.caseCode || target.caseCode,
              content: draft.content,
              tags: draft.tags,
              priority: draft.priority,
            });
            clearLiveDraft(draft.caseId);
            finalSnap = await loadWorkspaceSnapshot();
            if (active) {
              setSelectedCaseId(draft.caseId);
              setRecoveryNotice(
                `已自動救回上次意外離開前未及時寫入的案件編輯：「${
                  draft.title.trim() || draft.caseCode || target.caseCode
                }」`
              );
            }
          } else {
            clearLiveDraft();
          }
        }
        // Links and images used to live in separate lists below the content;
        // since v2.3 they are part of the content itself.
        finalSnap = await migrateAttachmentsIntoContent(finalSnap);
        if (active) {
          setNotebooks(finalSnap.notebooks);
          setCases(finalSnap.cases);
          setTasks(finalSnap.tasks);
          setLinks(finalSnap.links);
          setMedia(finalSnap.media);
        }
      } finally {
        if (active) setWorkspaceReady(true);
      }
    };
    void init();
    return () => {
      active = false;
    };
  }, []);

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


  // Desktop: show startup notices and import a legacy casenote-data.json once.
  const desktopStartupDoneRef = useRef(false);
  useEffect(() => {
    if (!desktopApi || !workspaceReady || desktopStartupDoneRef.current) return;
    desktopStartupDoneRef.current = true;
    void (async () => {
      try {
        const info = await desktopApi.getInfo();
        const notices = [...info.startupNotices];
        if (info.legacyImport) {
          const bundle = parseImportFile('casenote-data.json', info.legacyImport.content);
          const res = await importWorkspaceBundle(bundle, {
            target: { mode: 'original' },
            fallbackNotebookId: null,
            duplicateStrategy: 'skip',
          });
          await desktopApi.markLegacyImported();
          await reloadWorkspace();
          notices.push(
            `已從舊版資料檔匯入 ${res.importedCases} 筆案件（${info.legacyImport.path}，原檔已改名保留）。`
          );
        }
        if (notices.length > 0) setRecoveryNotice(notices.join('\n'));
      } catch (err) {
        setRecoveryNotice(
          `啟動檢查時發生問題：${err instanceof Error ? err.message : String(err)}`
        );
      }
    })();
  }, [workspaceReady, reloadWorkspace]);

  // Auto-restore from CaseNoteData/casenote-data.json if browser IndexedDB is empty
  const diskHydrateAttemptedRef = useRef(false);
  const [diskHydrationDone, setDiskHydrationDone] = useState(false);

  useEffect(() => {
    if (!workspaceReady || !bridgeChecked) return;
    if (diskHydrateAttemptedRef.current) return;
    diskHydrateAttemptedRef.current = true;

    if (!localBridge.available || notebooks.length > 0 || cases.length > 0) {
      setDiskHydrationDone(true);
      return;
    }

    const candidateDirs = Array.from(
      new Set(
        [preferences.dataPathHint.trim(), localBridge.defaultDataDir.trim()].filter(Boolean)
      )
    );
    if (candidateDirs.length === 0) {
      setDiskHydrationDone(true);
      return;
    }

    let active = true;
    const tryHydrateFromDisk = async () => {
      try {
        for (const dir of candidateDirs) {
          const res = await readViaLocalBridge(dir, 'casenote-data.json');
          if (!res.ok || !res.exists || !res.content) continue;
          const bundle = parseImportFile('casenote-data.json', res.content);
          if (bundle.cases.length === 0 && bundle.notebooks.length === 0) continue;

          await importWorkspaceBundle(bundle, {
            target: { mode: 'original' },
            fallbackNotebookId: null,
            duplicateStrategy: 'copy',
          });
          if (!active) return;
          await reloadWorkspace();
          if (!active) return;
          setRecoveryNotice(
            `已從本機資料檔自動載入 ${bundle.cases.length} 筆案件（來源：${res.fullPath ?? dir}）`
          );
          break;
        }
      } catch {
        // Ignore malformed or unreadable disk file during startup auto-check
      } finally {
        if (active) setDiskHydrationDone(true);
      }
    };

    void tryHydrateFromDisk();
    return () => {
      active = false;
    };
  }, [
    workspaceReady,
    bridgeChecked,
    localBridge.available,
    localBridge.defaultDataDir,
    notebooks.length,
    cases.length,
    preferences.dataPathHint,
    reloadWorkspace,
  ]);

  // Auto-sync workspace JSON to configured local Data path / bound folder when enabled
  useEffect(() => {
    if (!workspaceReady || !bridgeChecked || !diskHydrationDone || !preferences.autoLocalDataSync) {
      return;
    }
    if (notebooks.length === 0 && cases.length === 0) return;

    const dataPath = preferences.dataPathHint.trim();
    const canUseBridge = localBridge.available && dataPath.length > 0;
    if (!canUseBridge && !dataDirHandle) return;

    const timer = window.setTimeout(() => {
      const json = buildFullWorkspaceBackupJson(
        notebooks,
        cases,
        tasksByCase,
        linksByCase,
        mediaByCase
      );
      const timeStr = new Date().toLocaleTimeString('zh-TW', { hour12: false });

      if (canUseBridge) {
        void writeViaLocalBridge(dataPath, 'casenote-data.json', json).then((res) => {
          if (res.ok) {
            setLastDataSyncMsg(`上次自動寫入：${timeStr}（${res.fullPath ?? dataPath}）`);
          }
        });
      }

      if (dataDirHandle) {
        void queryDirectoryPermission(dataDirHandle)
          .then((perm) => {
            if (perm !== 'granted') return;
            return writeFileToDirectory(dataDirHandle, 'casenote-data.json', json).then(() => {
              setLastDataSyncMsg(
                `上次自動寫入：${timeStr}（資料夾：${dataDirHandle.name}/casenote-data.json）`
              );
            });
          })
          .catch(() => {
            // Permission may require a user gesture in Settings; avoid noisy runtime errors
          });
      }
    }, 800);

    return () => window.clearTimeout(timer);
  }, [
    workspaceReady,
    preferences.autoLocalDataSync,
    preferences.dataPathHint,
    localBridge.available,
    dataDirHandle,
    notebooks,
    cases,
    tasksByCase,
    linksByCase,
    mediaByCase,
  ]);

  // Periodic automatic backup snapshot & file export to Backup path / folder
  const backupContextRef = useRef({
    notebooks,
    cases,
    tasksByCase,
    linksByCase,
    mediaByCase,
    backupPathHint: preferences.backupPathHint,
    localBridgeAvailable: localBridge.available,
    backupDirHandle,
  });
  backupContextRef.current = {
    notebooks,
    cases,
    tasksByCase,
    linksByCase,
    mediaByCase,
    backupPathHint: preferences.backupPathHint,
    localBridgeAvailable: localBridge.available,
    backupDirHandle,
  };
  const lastAutoBackupDigestRef = useRef<string>('');

  useEffect(() => {
    // Desktop build: backups are made by the main process (see electron/backup.ts).
    if (!workspaceReady || desktopApi) return;
    const intervalMin = preferences.autoBackupIntervalMin;
    if (!intervalMin || intervalMin <= 0) return;

    const runAutoBackup = async () => {
      const ctx = backupContextRef.current;
      if (ctx.notebooks.length === 0 && ctx.cases.length === 0) return;

      const maxUpdated = ctx.cases.reduce(
        (max, c) => Math.max(max, getTimestampMillis(c.updatedAt)),
        0
      );
      const taskCount = Object.values(ctx.tasksByCase).reduce((s, arr) => s + arr.length, 0);
      const linkCount = Object.values(ctx.linksByCase).reduce((s, arr) => s + arr.length, 0);
      const mediaCount = Object.values(ctx.mediaByCase).reduce((s, arr) => s + arr.length, 0);
      const digest = `${ctx.notebooks.length}|${ctx.cases.length}|${maxUpdated}|${taskCount}|${linkCount}|${mediaCount}`;

      if (digest === lastAutoBackupDigestRef.current) return;

      const json = buildFullWorkspaceBackupJson(
        ctx.notebooks,
        ctx.cases,
        ctx.tasksByCase,
        ctx.linksByCase,
        ctx.mediaByCase
      );

      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
        now.getDate()
      ).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(
        now.getMinutes()
      ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const filename = `casenote-backup-${stamp}.json`;
      const timeStr = now.toLocaleTimeString('zh-TW', { hour12: false });

      let wroteSomewhere = false;
      const backupPath = ctx.backupPathHint.trim();
      if (ctx.localBridgeAvailable && backupPath) {
        const res = await writeViaLocalBridge(backupPath, filename, json);
        if (res.ok) {
          wroteSomewhere = true;
          setLastBackupSyncMsg(`上次自動備份：${timeStr}（${res.fullPath ?? filename}）`);
        }
      }

      if (ctx.backupDirHandle) {
        const perm = await queryDirectoryPermission(ctx.backupDirHandle);
        if (perm === 'granted') {
          try {
            await writeFileToDirectory(ctx.backupDirHandle, filename, json);
            wroteSomewhere = true;
            setLastBackupSyncMsg(
              `上次自動備份：${timeStr}（資料夾：${ctx.backupDirHandle.name}/${filename}）`
            );
          } catch {
            // Ignore background permission failure
          }
        }
      }

      await saveLocalBackupSnapshot({
        id: `auto-${Date.now()}`,
        createdAt: now.toISOString(),
        caseCount: ctx.cases.length,
        notebookCount: ctx.notebooks.length,
        jsonContent: json,
      }).catch(() => {});

      if (!wroteSomewhere) {
        setLastBackupSyncMsg(`上次本機快照自動備份：${timeStr}（已存於內建備份清單）`);
      }

      lastAutoBackupDigestRef.current = digest;
    };

    const intervalMs = Math.max(60_000, intervalMin * 60_000);
    const timer = window.setInterval(() => {
      void runAutoBackup();
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [workspaceReady, preferences.autoBackupIntervalMin]);

  // Sidebar & Tag aggregations (excluding trashed cases from active counts/tags)
  const counts = useMemo(() => {
    let pending = 0;
    let priority = 0;
    let archived = 0;
    let trash = 0;
    const byNotebook: Record<string, number> = {};

    for (const c of cases) {
      if (c.status === 'trashed') {
        trash += 1;
        continue;
      }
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
      } else if (viewMode !== 'trash') {
        if (c.status === 'pending') {
          byNotebook[c.notebookId] = (byNotebook[c.notebookId] ?? 0) + 1;
        }
      }
    }

    return {
      pending,
      priority,
      archived,
      all: pending + archived,
      trash,
      byNotebook,
    };
  }, [cases, viewMode]);

  const allTags = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of cases) {
      if (c.status === 'trashed') continue;
      for (const t of c.tags) {
        map.set(t, (map.get(t) ?? 0) + 1);
      }
    }
    return Array.from(map.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-Hant'));
  }, [cases]);

  // Notebooks in the chosen order ("最近編輯" = the notebook or any of its cases).
  const sortedNotebooks = useMemo(() => {
    if (notebookSortMode === 'manual') return notebooks;
    const list = [...notebooks];
    if (notebookSortMode === 'updatedDesc') {
      const lastEdit = new Map<string, number>();
      for (const nb of notebooks) lastEdit.set(nb.id, getTimestampMillis(nb.updatedAt));
      for (const c of cases) {
        if (c.status === 'trashed') continue;
        const t = getTimestampMillis(c.updatedAt);
        if (t > (lastEdit.get(c.notebookId) ?? Infinity)) lastEdit.set(c.notebookId, t);
      }
      return list.sort((a, b) => (lastEdit.get(b.id) ?? 0) - (lastEdit.get(a.id) ?? 0));
    }
    const dir = notebookSortMode === 'nameDesc' ? -1 : 1;
    return list.sort((a, b) => dir * NAME_COLLATOR.compare(a.name.trim(), b.name.trim()));
  }, [notebooks, cases, notebookSortMode]);

  // Filtered & sorted case lists
  const searchText = searchQuery.trim().toLowerCase();
  const searching = searchText.length > 0;

  const { filteredCases, treeCases } = useMemo(() => {
    const inStatusBucket = (c: CaseRecord) =>
      viewMode === 'trash' ? c.status === 'trashed' : c.status !== 'trashed';

    const passesView = (c: CaseRecord) => {
      if (!inStatusBucket(c)) return false;
      if (viewMode === 'trash') return true;
      if (viewMode === 'pending' && c.status !== 'pending') return false;
      if (viewMode === 'priority' && (c.status !== 'pending' || c.priority !== 'high')) {
        return false;
      }
      if (viewMode === 'archived' && c.status !== 'archived') return false;
      if (selectedTag && !c.tags.includes(selectedTag)) return false;
      return true;
    };

    const matchesSearch = (c: CaseRecord) => {
      const cTasks = tasksByCase[c.id] ?? [];
      const cLinks = linksByCase[c.id] ?? [];
      const haystack = [
        c.caseCode,
        c.title,
        c.customerIssue ?? '',
        contentToPlainText(c.content),
        ...c.tags,
        ...cTasks.map((t) => t.title),
        ...cLinks.map((l) => `${l.label} ${l.url}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(searchText);
    };

    const sortList = (list: CaseRecord[]) =>
      list.sort((a, b) => {
        if (viewMode === 'trash') {
          return (
            getTimestampMillis(b.deletedAt ?? b.updatedAt) -
            getTimestampMillis(a.deletedAt ?? a.updatedAt)
          );
        }
        // Pinned cases (置頂) stay on top whatever the order.
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        if (sortMode === 'priorityFirst' && a.priority !== b.priority) {
          return a.priority === 'high' ? -1 : 1;
        }
        if (sortMode === 'createdDesc') {
          return getTimestampMillis(b.createdAt) - getTimestampMillis(a.createdAt);
        }
        if (sortMode === 'titleAsc' || sortMode === 'titleDesc') {
          const dir = sortMode === 'titleDesc' ? -1 : 1;
          const ta = a.title.trim();
          const tb = b.title.trim();
          // Cases without a subject go last in both directions.
          if (!ta !== !tb) return ta ? -1 : 1;
          return dir * (NAME_COLLATOR.compare(ta, tb) || NAME_COLLATOR.compare(a.caseCode, b.caseCode));
        }
        if (sortMode === 'codeAsc' || sortMode === 'codeDesc') {
          // Case codes start with the filing date, so newest-first = descending.
          const dir = sortMode === 'codeDesc' ? -1 : 1;
          return dir * NAME_COLLATOR.compare(a.caseCode, b.caseCode);
        }
        return getTimestampMillis(b.updatedAt) - getTimestampMillis(a.updatedAt);
      });

    if (searching) {
      // Search looks through every notebook (and every status except the trash,
      // which is searched only from the trash view).
      const hits = sortList(cases.filter((c) => inStatusBucket(c) && matchesSearch(c)));
      return { filteredCases: hits, treeCases: hits };
    }

    const inView = sortList(cases.filter(passesView));
    return {
      treeCases: inView,
      filteredCases:
        selectedNotebookId === 'all' || viewMode === 'trash'
          ? inView
          : inView.filter((c) => c.notebookId === selectedNotebookId),
    };
  }, [
    cases,
    viewMode,
    selectedNotebookId,
    selectedTag,
    searchText,
    searching,
    sortMode,
    tasksByCase,
    linksByCase,
  ]);

  // Keep selectedCaseId coherent
  const selectedCase = useMemo(
    () => cases.find((c) => c.id === selectedCaseId) ?? null,
    [cases, selectedCaseId]
  );

  // Clicking a notebook or a status tab opens its first case (or shows "無案件").
  const autoSelectFirstRef = useRef(false);
  const handleSelectNotebook = useCallback((id: string | 'all') => {
    setSelectedNotebookId(id);
    autoSelectFirstRef.current = true;
  }, []);
  const handleSelectViewMode = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    autoSelectFirstRef.current = true;
  }, []);
  // Opening a case from elsewhere (e.g. a related case): show the view that contains it.
  const handleOpenCaseAnywhere = useCallback(
    (caseId: string) => {
      const target = cases.find((c) => c.id === caseId);
      if (!target) return;
      autoSelectFirstRef.current = false;
      setSearchQuery('');
      setSelectedTag(null);
      setViewMode(target.status === 'trashed' ? 'trash' : 'all');
      setSelectedNotebookId(target.notebookId);
      setSelectedCaseId(caseId);
      setMobileShowEditor(true);
    },
    [cases]
  );
  // Recently opened cases (most recent first), kept between sessions.
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem('casenote_recent_v1') ?? '[]');
      return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (!selectedCaseId) return;
    setRecentIds((prev) =>
      prev[0] === selectedCaseId ? prev : [selectedCaseId, ...prev.filter((id) => id !== selectedCaseId)].slice(0, RECENT_MAX)
    );
  }, [selectedCaseId]);
  useEffect(() => {
    try {
      localStorage.setItem('casenote_recent_v1', JSON.stringify(recentIds));
    } catch {
      // Ignore storage write errors
    }
  }, [recentIds]);
  const recentCases = useMemo(() => {
    const byId = new Map(cases.map((c) => [c.id, c]));
    return recentIds
      .map((id) => byId.get(id))
      .filter((c): c is CaseRecord => !!c && c.status !== 'trashed');
  }, [recentIds, cases]);

  const handleTogglePin = useCallback(async (caseId: string, pinned: boolean) => {
    const saved = await setCasePinned(caseId, pinned);
    if (saved) setCases((prev) => prev.map((c) => (c.id === saved.id ? saved : c)));
  }, []);

  useEffect(() => {
    if (!autoSelectFirstRef.current || searching) return;
    autoSelectFirstRef.current = false;
    setSelectedCaseId(filteredCases[0]?.id ?? null);
  }, [filteredCases, searching]);

  // Typing a search shows the matching cases only; a case opens when clicked.
  useEffect(() => {
    if (searchText) {
      setSelectedCaseId(null);
      setMobileShowEditor(false);
    }
  }, [searchText]);

  useEffect(() => {
    if (searching) return;
    const selectedVisible = selectedCaseId && filteredCases.some((c) => c.id === selectedCaseId);
    const selectedWasTrashedOutsideTrash =
      selectedCase?.status === 'trashed' && viewMode !== 'trash';
    const selectedExistsAtAll = selectedCaseId && cases.some((c) => c.id === selectedCaseId);

    if (filteredCases.length > 0 && (!selectedCaseId || !selectedExistsAtAll || selectedWasTrashedOutsideTrash || (!selectedVisible && viewMode === 'trash'))) {
      setSelectedCaseId(filteredCases[0].id);
    } else if (filteredCases.length === 0 && (selectedWasTrashedOutsideTrash || viewMode === 'trash')) {
      setSelectedCaseId(null);
    }
  }, [filteredCases, selectedCaseId, selectedCase, cases, viewMode, searching]);

  if (!workspaceReady) {
    return (
      <div id="boot-splash">
        <div className="logo">案</div>
        <div className="name">立案進度紀錄筆記</div>
        <div className="hint">
          <span className="spin" />
          正在載入資料…
        </div>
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
    if (viewMode === 'archived' || viewMode === 'trash') {
      setViewMode('pending');
    }
    setSelectedCaseId(created.id);
    setMobileShowEditor(true);
  };

  const handleMoveToTrashWithUndo = async (c: CaseRecord) => {
    await moveCaseToTrash(c.id);
    if (selectedCaseId === c.id) {
      setMobileShowEditor(false);
    }
    await reloadWorkspace();
    if (trashToastTimerRef.current) {
      window.clearTimeout(trashToastTimerRef.current);
    }
    setTrashToast({
      caseId: c.id,
      title: c.title.trim() || c.caseCode,
    });
    trashToastTimerRef.current = window.setTimeout(() => {
      setTrashToast(null);
    }, 5500);
  };

  const handleRestoreFromTrash = async (caseId: string) => {
    await restoreCaseFromTrash(caseId);
    if (trashToast?.caseId === caseId) {
      setTrashToast(null);
    }
    await reloadWorkspace();
  };

  const handleDeleteOrTrashCase = (c: CaseRecord) => {
    if (c.status === 'trashed') {
      setDeletingCase(c);
    } else {
      void handleMoveToTrashWithUndo(c);
    }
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

  const VIEW_NAMES: Record<ViewMode, string> = {
    pending: '未處理',
    priority: '重點處理',
    archived: '已歸檔',
    all: '全部',
    trash: '回收桶',
  };
  const editorEmptyState: { title: string; description: string } | undefined = searching
    ? filteredCases.length > 0
      ? {
          title: '請從左側搜尋結果點選案件',
          description: `共找到 ${filteredCases.length} 筆包含「${searchQuery.trim()}」的案件。`,
        }
      : { title: '無符合的案件', description: `找不到包含「${searchQuery.trim()}」的案件。` }
    : filteredCases.length === 0
    ? {
        title: selectedNotebookId === 'all' || viewMode === 'trash' ? '無案件' : `「${selectedNotebookName}」無案件`,
        description:
          viewMode === 'trash'
            ? '回收桶目前是空的。'
            : `目前在「${VIEW_NAMES[viewMode]}」中沒有案件，可以按右上角「新增案件」建立。`,
      }
    : undefined;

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
              立案進度紀錄筆記
            </span>
            <span
              className="text-[11px] font-mono tabular-nums cn-text-muted ml-0.5"
              title={`目前運行版本 v${APP_VERSION}`}
            >
              v{APP_VERSION}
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
                { id: 'all', label: '全部' },
                { id: 'trash', label: counts.trash > 0 ? `回收桶 (${counts.trash})` : '回收桶' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleSelectViewMode(tab.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  viewMode === tab.id
                    ? tab.id === 'trash'
                      ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 shadow-xs'
                      : 'cn-surface cn-text shadow-xs'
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
                title="左側以樹狀顯示記事本與底下的案件"
                className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  !layout.leftHidden && layout.leftMode === 'stacked'
                    ? 'cn-surface cn-text shadow-xs'
                    : 'cn-text-muted hover:cn-text'
                }`}
              >
                <ListTree className="w-3.5 h-3.5" />
                樹狀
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
              {/* Tree: notebooks as branches, their cases as leaves */}
              <CaseTreePane
                notebooks={sortedNotebooks}
                notebookSortMode={notebookSortMode}
                onChangeNotebookSortMode={setNotebookSortMode}
                caseSortMode={sortMode}
                onChangeCaseSortMode={setSortMode}
                recentCases={recentCases}
                onOpenRecent={(id) => {
                  if (treeCases.some((c) => c.id === id)) {
                    setSelectedCaseId(id);
                    setMobileShowEditor(true);
                  } else {
                    handleOpenCaseAnywhere(id);
                  }
                }}
                onClearRecent={() => setRecentIds([])}
                onTogglePin={handleTogglePin}
                cases={treeCases}
                selectedNotebookId={selectedNotebookId}
                selectedCaseId={selectedCaseId}
                viewMode={viewMode}
                searchQuery={searchQuery}
                selectedTag={selectedTag}
                onClearTag={() => setSelectedTag(null)}
                onSelectNotebook={handleSelectNotebook}
                onSelectCase={(id) => {
                  setSelectedCaseId(id);
                  setMobileShowEditor(true);
                }}
                onNewNotebook={() => {
                  setEditingNotebook(null);
                  setNotebookModalOpen(true);
                }}
                onEditNotebook={(nb) => {
                  setEditingNotebook(nb);
                  setNotebookModalOpen(true);
                }}
                onDeleteNotebook={(nb) => setDeletingNotebook(nb)}
              />
              {/* Small screens: the menu button still opens the full navigation drawer */}
              <Sidebar
                drawerOnly
                notebooks={sortedNotebooks}
                notebookSortMode={notebookSortMode}
                onChangeNotebookSortMode={setNotebookSortMode}
                selectedNotebookId={selectedNotebookId}
                onSelectNotebook={handleSelectNotebook}
                viewMode={viewMode}
                onSelectViewMode={handleSelectViewMode}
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
                notebooks={sortedNotebooks}
                notebookSortMode={notebookSortMode}
                onChangeNotebookSortMode={setNotebookSortMode}
                selectedNotebookId={selectedNotebookId}
                onSelectNotebook={handleSelectNotebook}
                viewMode={viewMode}
                onSelectViewMode={handleSelectViewMode}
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
                totalCasesInWorkspace={counts.all}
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
                onQuickDeleteCase={handleDeleteOrTrashCase}
                onQuickRestoreCase={(c) => void handleRestoreFromTrash(c.id)}
                onEmptyTrash={() => setEmptyTrashConfirmOpen(true)}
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
            emptyState={editorEmptyState}
            notebooks={notebooks}
            tasks={selectedCase ? tasksByCase[selectedCase.id] ?? [] : []}
            allCases={cases}
            tasksByCase={tasksByCase}
            onAddRelated={async (caseId, otherIds) => {
              const saved = await addRelatedCases(caseId, otherIds);
              if (saved) setCases((prev) => prev.map((c) => (c.id === saved.id ? saved : c)));
            }}
            onRemoveRelated={async (caseId, otherId) => {
              const changed = await removeRelatedCase(caseId, otherId);
              const byId = new Map(changed.map((c) => [c.id, c]));
              setCases((prev) => prev.map((c) => byId.get(c.id) ?? c));
            }}
            onOpenCase={handleOpenCaseAnywhere}
            onTogglePin={handleTogglePin}
            highlightQuery={searchQuery}
            existingTags={allTags.map((t) => t.tag)}
            onBackMobile={() => setMobileShowEditor(false)}
            onSaveCase={async (caseId, payload) => {
              // Real-time save: update just this case in memory instead of
              // reloading the whole workspace on every pause in typing.
              const saved = await updateCaseDetails(caseId, payload);
              if (saved) {
                setCases((prev) => prev.map((c) => (c.id === saved.id ? saved : c)));
              } else {
                await reloadWorkspace();
              }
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
            onRestoreFromTrash={handleRestoreFromTrash}
            onDeleteCase={handleDeleteOrTrashCase}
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
            ? cases.filter((c) => c.notebookId === deletingNotebook.id && c.status !== 'trashed')
                .length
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
        title="永久刪除案件"
        description={`確定要從回收桶永久刪除案件「${
          deletingCase?.title.trim() || deletingCase?.caseCode || ''
        }」嗎？`}
        warningNote="提醒：在回收桶內執行刪除將會「永久刪除」此案件及其所有任務、連結與附圖，刪除後無法再還原！"
        confirmLabel="確認永久刪除"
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

      <ConfirmDeleteModal
        open={emptyTrashConfirmOpen}
        title="永久清空回收桶"
        description={`確定要永久清空回收桶內的全部 ${counts.trash} 筆案件嗎？`}
        warningNote="提醒：清空回收桶將會「永久刪除」桶內所有案件與底下的任務、連結及附圖，執行後完全無法還原！"
        confirmLabel="永久清空全部"
        onClose={() => setEmptyTrashConfirmOpen(false)}
        onConfirm={async () => {
          await emptyTrashCascade();
          if (viewMode === 'trash') {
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
        activeNotebookId={selectedNotebookId === 'all' ? null : selectedNotebookId}
      />

      <ImportModal
        open={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        notebooks={notebooks}
        existingCases={cases}
        backsUpBeforeImport={desktopApi !== null}
        onConfirmImport={async (bundle, options) => {
          if (desktopApi) {
            // Safety copy first; if it fails, nothing is imported.
            await desktopApi.backup.create('pre-import');
          }
          const res = await importWorkspaceBundle(bundle, options);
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
        localBridge={localBridge}
        lastDataSyncMsg={lastDataSyncMsg}
        lastBackupSyncMsg={lastBackupSyncMsg}
        onNotifyDataWritten={setLastDataSyncMsg}
        onNotifyBackupWritten={setLastBackupSyncMsg}
        notebooks={notebooks}
        cases={cases}
        tasksByCase={tasksByCase}
        linksByCase={linksByCase}
        mediaByCase={mediaByCase}
        onRestoreBackupJson={async (jsonText) => {
          const bundle = parseImportFile('snapshot.json', jsonText);
          await importWorkspaceBundle(bundle, {
            target: { mode: 'original' },
            fallbackNotebookId: notebooks[0]?.id ?? null,
            duplicateStrategy: 'skip',
          });
          await reloadWorkspace();
        }}
      />

      {/* Crash-Recovery Draft Restored Toast */}
      {recoveryNotice && (
        <div className="fixed bottom-5 left-5 z-50 flex items-center gap-3 px-4 py-2.5 cn-surface border border-emerald-400/60 dark:border-emerald-700/60 rounded-xl shadow-lg text-xs cn-text">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          <span className="max-w-[420px] leading-relaxed whitespace-pre-line">{recoveryNotice}</span>
          <button
            type="button"
            onClick={() => setRecoveryNotice(null)}
            className="p-0.5 cn-text-muted hover:cn-text cursor-pointer shrink-0"
            aria-label="關閉救回提示"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Undo Trash Toast */}
      {trashToast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-3 px-4 py-2.5 cn-surface border cn-border rounded-xl shadow-lg text-xs cn-text">
          <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
          <span className="max-w-[220px] truncate">
            已將「{trashToast.title}」移至回收桶
          </span>
          <button
            type="button"
            onClick={() => void handleRestoreFromTrash(trashToast.caseId)}
            className="inline-flex items-center gap-1 font-semibold cn-accent-text hover:underline cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3 h-3" />
            反悔復原
          </button>
          <button
            type="button"
            onClick={() => setTrashToast(null)}
            className="p-0.5 cn-text-muted hover:cn-text cursor-pointer shrink-0"
            aria-label="關閉提示"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
