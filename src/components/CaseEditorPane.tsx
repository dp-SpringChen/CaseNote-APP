import { useEffect, useRef, useState } from 'react';
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Copy,
  Download,
  Edit2,
  Flame,
  FolderInput,
  Pin,
  Hash,
  ImagePlus,
  Link2,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CasePriority,
  CaseRecord,
  CaseTask,
  Notebook,
} from '../types';
import { SCHEMA_LIMITS } from '../types';
import { formatTimestamp, getTimestampMillis } from '../utils/exportCases';
import { isContentEmpty } from '../utils/richContent';
import { RichContentEditor, type RichContentEditorHandle } from './RichContentEditor';
import { RelatedCasePanel, RelatedCasesSection } from './RelatedCases';
import { relatedCaseIdsOf } from '../services/localWorkspaceStore';
import { clearLiveDraft, saveLiveDraft } from '../utils/localFsSync';
import { registerFlusher } from '../desktop/flushRegistry';

/** Edits are written to disk this long after the last keystroke. */
const REALTIME_SAVE_DELAY_MS = 300;

interface CaseEditorPaneProps {
  selectedCase: CaseRecord | null;
  /** What to show when no case is open (e.g. "無案件", no search results). */
  emptyState?: { title: string; description: string };
  notebooks: Notebook[];
  tasks: CaseTask[];
  /** Every case and task, for the related-cases list and split view. */
  allCases: CaseRecord[];
  tasksByCase: Record<string, CaseTask[]>;
  onAddRelated: (caseId: string, otherIds: string[]) => Promise<void>;
  onRemoveRelated: (caseId: string, otherId: string) => Promise<void>;
  onOpenCase: (caseId: string) => void;
  onTogglePin: (caseId: string, pinned: boolean) => void;
  /** Current search text: its matches are highlighted in the content. */
  highlightQuery: string;
  existingTags: string[];
  onBackMobile: () => void;
  onSaveCase: (
    caseId: string,
    payload: {
      title: string;
      customerIssue: string;
      content: string;
      caseCode: string;
      tags: string[];
      priority: CasePriority;
    }
  ) => Promise<void>;
  onMoveNotebook: (caseId: string, notebookId: string) => Promise<void>;
  onArchiveCase: (caseId: string) => Promise<void>;
  onReopenCase: (caseId: string) => Promise<void>;
  onRestoreFromTrash: (caseId: string) => Promise<void>;
  onDeleteCase: (c: CaseRecord) => void;
  onExportSingleCase: () => void;
  onAddTask: (caseId: string, title: string) => Promise<void>;
  onToggleTask: (taskId: string, completed: boolean) => Promise<void>;
  onUpdateTaskTitle: (taskId: string, title: string) => Promise<void>;
  onSwapTaskOrder: (
    taskA: { id: string; sortOrder: number },
    taskB: { id: string; sortOrder: number }
  ) => Promise<void>;
  onOpenMoveTaskModal: (task: CaseTask) => void;
  onDeleteTask: (taskId: string) => Promise<void>;
}

export function CaseEditorPane({
  selectedCase,
  notebooks,
  tasks,
  allCases,
  tasksByCase,
  onAddRelated,
  onRemoveRelated,
  onOpenCase,
  onTogglePin,
  highlightQuery,
  existingTags,
  onBackMobile,
  onSaveCase,
  onMoveNotebook,
  onArchiveCase,
  onReopenCase,
  onRestoreFromTrash,
  onDeleteCase,
  onExportSingleCase,
  onAddTask,
  onToggleTask,
  onUpdateTaskTitle,
  onSwapTaskOrder,
  onOpenMoveTaskModal,
  onDeleteTask,
  emptyState,
}: CaseEditorPaneProps) {
  const [title, setTitle] = useState('');
  const [customerIssue, setCustomerIssue] = useState('');
  const [caseCode, setCaseCode] = useState('');
  const [content, setContent] = useState('');
  const [tags, setTags] = useState<string[]>([]);
  const [priority, setPriority] = useState<CasePriority>('normal');
  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving'>('saved');
  // Which case the fields above currently hold. Right after switching cases the
  // fields still contain the previous case for one render; nothing may be saved
  // (or drafted) for the new case until they have been loaded.
  const [loadedCaseId, setLoadedCaseId] = useState<string | null>(null);
  // Related case shown in the split view on the right (相關案件).
  const [relatedViewId, setRelatedViewId] = useState<string | null>(null);

  // Tag adder
  const [newTagInput, setNewTagInput] = useState('');

  // Task inputs
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskValue, setEditingTaskValue] = useState('');

  // Link adder
  const [showLinkForm, setShowLinkForm] = useState(false);
  const [linkLabel, setLinkLabel] = useState('');
  const [linkUrl, setLinkUrl] = useState('');

  // Inline image status
  const [mediaBusy, setMediaBusy] = useState(false);
  const [mediaNotice, setMediaNotice] = useState<string | null>(null);
  const [headerClipboardNotice, setHeaderClipboardNotice] = useState<string | null>(null);

  const caseCodeInputRef = useRef<HTMLInputElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const contentEditorRef = useRef<RichContentEditorHandle | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const activeCaseIdRef = useRef<string | null>(null);
  const latestDraftRef = useRef<{
    caseId: string;
    fallbackCode: string;
    title: string;
    customerIssue: string;
    caseCode: string;
    content: string;
    tags: string[];
    priority: CasePriority;
    dirty: boolean;
    readOnly: boolean;
    baseUpdatedAt: number;
  } | null>(null);
  const onSaveCaseRef = useRef(onSaveCase);
  onSaveCaseRef.current = onSaveCase;

  const isArchived = selectedCase?.status === 'archived';
  const isTrashed = selectedCase?.status === 'trashed';
  const isReadOnly = isArchived || isTrashed;

  const fieldsLoaded = selectedCase !== null && loadedCaseId === selectedCase.id;
  const hasUnsavedChanges =
    selectedCase !== null &&
    fieldsLoaded &&
    (title !== selectedCase.title ||
      customerIssue !== (selectedCase.customerIssue ?? '') ||
      caseCode !== selectedCase.caseCode ||
      content !== selectedCase.content ||
      priority !== selectedCase.priority ||
      JSON.stringify(tags) !== JSON.stringify(selectedCase.tags));

  // Keep latest draft snapshot ref updated synchronously for switch/unload flushes
  if (selectedCase && fieldsLoaded && activeCaseIdRef.current === selectedCase.id) {
    latestDraftRef.current = {
      caseId: selectedCase.id,
      fallbackCode: selectedCase.caseCode,
      title,
      customerIssue,
      caseCode,
      content,
      tags,
      priority,
      dirty: hasUnsavedChanges,
      readOnly: isReadOnly,
      baseUpdatedAt: getTimestampMillis(selectedCase.updatedAt),
    };
  }

  // Sync draft state when switching cases (flushing any unsaved changes from previous case first)
  useEffect(() => {
    const prev = latestDraftRef.current;
    if (prev && prev.dirty && !prev.readOnly && (!selectedCase || prev.caseId !== selectedCase.id)) {
      void onSaveCaseRef
        .current(prev.caseId, {
          title: prev.title.trim(),
          customerIssue: prev.customerIssue,
          caseCode: prev.caseCode.trim() || prev.fallbackCode,
          content: prev.content,
          tags: prev.tags,
          priority: prev.priority,
        })
        .then(() => {
          clearLiveDraft(prev.caseId);
        });
    }

    if (!selectedCase) {
      activeCaseIdRef.current = null;
      latestDraftRef.current = null;
      setLoadedCaseId(null);
      return;
    }
    const switchedCase = activeCaseIdRef.current !== selectedCase.id;
    if (switchedCase) {
      activeCaseIdRef.current = selectedCase.id;
      const initialIssue = selectedCase.customerIssue ?? '';
      setTitle(selectedCase.title);
      setCustomerIssue(initialIssue);
      setCaseCode(selectedCase.caseCode);
      setContent(selectedCase.content);
      setTags(selectedCase.tags);
      setPriority(selectedCase.priority);
      setLoadedCaseId(selectedCase.id);
      setRelatedViewId(null);
      setSaveState('saved');
      setEditingTaskId(null);
      setNewTaskTitle('');
      setShowLinkForm(false);
      setLinkLabel('');
      setLinkUrl('');
      setMediaNotice(null);
      setHeaderClipboardNotice(null);

      // Auto-focus subject input when opening a newly created blank case
      if (!selectedCase.title.trim() && !initialIssue.trim() && isContentEmpty(selectedCase.content)) {
        requestAnimationFrame(() => {
          titleInputRef.current?.focus();
        });
      }
    }
  }, [selectedCase]);

  const commitSave = async () => {
    if (!selectedCase || isReadOnly) return;
    if (!hasUnsavedChanges) {
      clearLiveDraft(selectedCase.id);
      setSaveState('saved');
      return;
    }
    setSaveState('saving');
    try {
      await onSaveCase(selectedCase.id, {
        title: title.trim(),
        customerIssue,
        caseCode: caseCode.trim() || selectedCase.caseCode,
        content,
        tags,
        priority,
      });
      clearLiveDraft(selectedCase.id);
      setSaveState('saved');
    } catch (err) {
      setSaveState('dirty');
      throw err;
    }
  };

  // Keystroke crash-recovery mirror + real-time save shortly after typing pauses
  useEffect(() => {
    if (!selectedCase || isReadOnly || !hasUnsavedChanges) {
      return;
    }
    setSaveState('dirty');
    saveLiveDraft({
      caseId: selectedCase.id,
      title: title.trim(),
      customerIssue,
      caseCode: caseCode.trim() || selectedCase.caseCode,
      content,
      tags,
      priority,
      updatedAt: Date.now(),
      baseUpdatedAt: getTimestampMillis(selectedCase.updatedAt),
    });

    const timer = window.setTimeout(() => {
      void commitSave();
    }, REALTIME_SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [title, customerIssue, caseCode, content, tags, priority, selectedCase?.id, selectedCase?.updatedAt, loadedCaseId]);

  // Flush unsaved edits immediately when the window hides or closes
  useEffect(() => {
    const flushNow = async (): Promise<void> => {
      const d = latestDraftRef.current;
      if (!d || !d.dirty || d.readOnly) return;
      saveLiveDraft({
        caseId: d.caseId,
        title: d.title.trim(),
        customerIssue: d.customerIssue,
        caseCode: d.caseCode.trim() || d.fallbackCode,
        content: d.content,
        tags: d.tags,
        priority: d.priority,
        updatedAt: Date.now(),
        baseUpdatedAt: d.baseUpdatedAt,
      });
      await onSaveCaseRef.current(d.caseId, {
        title: d.title.trim(),
        customerIssue: d.customerIssue,
        caseCode: d.caseCode.trim() || d.fallbackCode,
        content: d.content,
        tags: d.tags,
        priority: d.priority,
      });
      clearLiveDraft(d.caseId);
    };
    const flushQuietly = () => {
      void flushNow().catch(() => {
        // the crash-recovery draft above is still in place
      });
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushQuietly();
      }
    };

    const unregister = registerFlusher(flushNow);
    window.addEventListener('beforeunload', flushQuietly);
    window.addEventListener('pagehide', flushQuietly);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      unregister();
      window.removeEventListener('beforeunload', flushQuietly);
      window.removeEventListener('pagehide', flushQuietly);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, []);

  // Ctrl+S / Cmd+S manual save shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void commitSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  if (!selectedCase) {
    return (
      <main className="hidden lg:flex flex-1 h-full items-center justify-center cn-surface px-8">
        <div className="max-w-sm text-center">
          <h2 className="text-base font-semibold cn-text mb-1.5">
            {emptyState?.title ?? '選擇左側案件以檢視或編輯'}
          </h2>
          <p className="text-sm cn-text-muted leading-relaxed">
            {emptyState?.description ??
              '您可以在左側切換「未處理」、「重點處理」或「已歸檔」視圖，亦可點擊右上方「新增案件」立即立案。'}
          </p>
        </div>
      </main>
    );
  }

  const isDefaultAutoCode = (val: string) => /^CASE-(?:\d{4}-)?\d+$/i.test(val.trim());

  const showHeaderNotice = (msg: string) => {
    setHeaderClipboardNotice(msg);
    window.setTimeout(() => {
      setHeaderClipboardNotice((prev) => (prev === msg ? null : prev));
    }, 2800);
  };

  const handleClearCaseCode = () => {
    if (isReadOnly) return;
    setCaseCode('');
    requestAnimationFrame(() => {
      caseCodeInputRef.current?.focus();
    });
  };

  const handlePasteCaseCode = async () => {
    if (isReadOnly) return;
    try {
      const raw = await navigator.clipboard?.readText();
      if (typeof raw !== 'string') throw new Error('clipboard_unavailable');
      const cleaned = raw.trim().replace(/\r?\n/g, '').slice(0, SCHEMA_LIMITS.CASE_CODE_MAX);
      if (!cleaned) {
        showHeaderNotice('剪貼簿目前沒有文字內容');
        return;
      }
      setCaseCode(cleaned);
      requestAnimationFrame(() => {
        caseCodeInputRef.current?.focus();
      });
    } catch {
      setCaseCode('');
      requestAnimationFrame(() => {
        caseCodeInputRef.current?.focus();
      });
      showHeaderNotice('已清空立案編號，請按 Ctrl+V 直接貼上');
    }
  };

  const handleClearTitle = () => {
    if (isReadOnly) return;
    setTitle('');
    requestAnimationFrame(() => {
      titleInputRef.current?.focus();
    });
  };

  const handlePrefixCaseCodeToTitle = () => {
    if (isReadOnly || !selectedCase) return;
    const activeCode = (caseCode.trim() || selectedCase.caseCode).trim();
    if (!activeCode) return;
    const prefix = `${activeCode}-`;
    const trimmedTitle = title.trim();

    let nextTitle = '';
    if (!trimmedTitle || trimmedTitle === '新立案案件' || trimmedTitle === '未命名立案') {
      nextTitle = prefix;
    } else if (trimmedTitle.startsWith(prefix)) {
      nextTitle = trimmedTitle;
    } else if (selectedCase.caseCode && trimmedTitle.startsWith(`${selectedCase.caseCode}-`)) {
      nextTitle = `${prefix}${trimmedTitle.slice(selectedCase.caseCode.length + 1)}`;
    } else {
      nextTitle = `${prefix}${trimmedTitle}`;
    }

    const clamped = nextTitle.slice(0, SCHEMA_LIMITS.CASE_TITLE_MAX);
    setTitle(clamped);
    requestAnimationFrame(() => {
      const el = titleInputRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(clamped.length, clamped.length);
      }
    });
  };

  const handlePasteTitle = async () => {
    if (isReadOnly || !selectedCase) return;
    const activeCode = (caseCode.trim() || selectedCase.caseCode).trim();
    const prefix = `${activeCode}-`;

    try {
      const raw = await navigator.clipboard?.readText();
      if (typeof raw !== 'string') throw new Error('clipboard_unavailable');
      const pasted = raw.trim().replace(/\r?\n/g, ' ');
      if (!pasted) {
        showHeaderNotice('剪貼簿目前沒有文字內容');
        return;
      }

      let nextTitle = pasted;
      if (
        (title === prefix || title.endsWith('-')) &&
        !pasted.startsWith(prefix) &&
        !(activeCode && pasted.startsWith(`${activeCode}-`))
      ) {
        nextTitle = `${title}${pasted}`;
      }

      const clamped = nextTitle.slice(0, SCHEMA_LIMITS.CASE_TITLE_MAX);
      setTitle(clamped);
      requestAnimationFrame(() => {
        const el = titleInputRef.current;
        if (el) {
          el.focus();
          el.setSelectionRange(clamped.length, clamped.length);
        }
      });
    } catch {
      if (!title.endsWith('-')) {
        setTitle('');
      }
      requestAnimationFrame(() => {
        const el = titleInputRef.current;
        if (el) {
          el.focus();
          const len = el.value.length;
          el.setSelectionRange(len, len);
        }
      });
      showHeaderNotice(
        title.endsWith('-') ? '請按 Ctrl+V 將料號貼在「-」後方' : '已清空主旨，請按 Ctrl+V 直接貼上'
      );
    }
  };

  const handleInsertTimestamp = () => {
    if (isReadOnly) return;
    contentEditorRef.current?.insertTimestamp();
  };

  const handleAddTag = (tagToAdd: string) => {
    if (isReadOnly) return;
    const clean = tagToAdd.trim().replace(/^#/, '').slice(0, SCHEMA_LIMITS.CASE_TAG_LEN_MAX);
    if (!clean) return;
    if (tags.includes(clean)) {
      setNewTagInput('');
      return;
    }
    if (tags.length >= SCHEMA_LIMITS.CASE_TAGS_MAX) return;
    setTags([...tags, clean]);
    setNewTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    if (isReadOnly) return;
    setTags(tags.filter((t) => t !== tag));
  };

  const handlePriorityToggle = async () => {
    if (isReadOnly) return;
    const nextPriority: CasePriority = priority === 'high' ? 'normal' : 'high';
    setPriority(nextPriority);
    await onSaveCase(selectedCase.id, {
      title: title.trim(),
      customerIssue,
      caseCode: caseCode.trim() || selectedCase.caseCode,
      content,
      tags,
      priority: nextPriority,
    });
    setSaveState('saved');
  };

  const handleArchiveAction = async () => {
    if (hasUnsavedChanges) {
      await commitSave();
    }
    await onArchiveCase(selectedCase.id);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).filter((f) => f.type.startsWith('image/'));
    e.target.value = '';
    if (files.length === 0) return;
    await contentEditorRef.current?.insertImageFiles(files);
  };

  const handleAddTaskSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTaskTitle.trim();
    if (!trimmed) return;
    await onAddTask(selectedCase.id, trimmed);
    setNewTaskTitle('');
  };

  const handleAddLinkSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!linkUrl.trim()) return;
    contentEditorRef.current?.insertLink(linkUrl, linkLabel);
    setLinkLabel('');
    setLinkUrl('');
    setShowLinkForm(false);
  };

  const relatedIds = relatedCaseIdsOf(selectedCase.id, allCases);
  const relatedCases = relatedIds
    .map((id) => allCases.find((c) => c.id === id))
    .filter((c): c is CaseRecord => Boolean(c))
    .sort((a, b) => a.caseCode.localeCompare(b.caseCode));
  const relatedView =
    relatedViewId && relatedIds.includes(relatedViewId)
      ? allCases.find((c) => c.id === relatedViewId) ?? null
      : null;

  const sortedTasks = [...tasks].sort((a, b) => a.sortOrder - b.sortOrder);
  const doneTaskCount = sortedTasks.filter((t) => t.completed).length;

  return (
    <main className="flex-1 h-full flex flex-col cn-surface min-w-0">
      {/* Top Document Action Toolbar */}
      <div className="px-4 lg:px-6 py-2.5 border-b cn-border flex items-center justify-between gap-3 cn-surface flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackMobile}
            className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium cn-text-secondary cn-surface-alt border cn-border rounded-lg cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            返回列表
          </button>

          {/* Notebook Mover */}
          <div className="inline-flex items-center gap-1.5">
            <FolderInput className="w-3.5 h-3.5 cn-text-muted shrink-0" />
            <select
              aria-label="搬移記事本"
              disabled={isReadOnly}
              value={selectedCase.notebookId}
              onChange={(e) => onMoveNotebook(selectedCase.id, e.target.value)}
              className="text-xs font-medium cn-text-secondary cn-surface-alt border cn-border rounded-md px-2.5 py-1.5 focus:outline-none disabled:opacity-60 cursor-pointer"
            >
              {notebooks.map((nb) => (
                <option key={nb.id} value={nb.id}>
                  記事本：{nb.name}
                </option>
              ))}
            </select>
          </div>

          {/* Priority Toggle */}
          <button
            type="button"
            disabled={isReadOnly}
            onClick={handlePriorityToggle}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 ${
              priority === 'high'
                ? 'bg-amber-50 border-amber-300 text-amber-800 dark:bg-amber-950/40 dark:border-amber-700 dark:text-amber-300'
                : 'cn-surface cn-border cn-text-secondary hover:opacity-90'
            }`}
          >
            <Flame
              className={`w-3.5 h-3.5 ${priority === 'high' ? 'text-amber-600 dark:text-amber-400' : 'cn-text-muted'}`}
            />
            {priority === 'high' ? '重點處理中' : '一般處理'}
          </button>

          {/* Pin (置頂) */}
          {!isTrashed && (
            <button
              type="button"
              onClick={() => onTogglePin(selectedCase.id, !selectedCase.pinned)}
              aria-pressed={!!selectedCase.pinned}
              title={selectedCase.pinned ? '取消置頂' : '置頂：固定在記事本與列表的最上方'}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                selectedCase.pinned ? 'cn-accent-soft cn-border' : 'cn-surface cn-border cn-text-secondary hover:opacity-90'
              }`}
            >
              <Pin className={`w-3.5 h-3.5 ${selectedCase.pinned ? 'fill-current' : 'cn-text-muted'}`} />
              {selectedCase.pinned ? '已置頂' : '置頂'}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Save State Indicator + Manual Save */}
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => void commitSave()}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                saveState === 'dirty'
                  ? 'cn-accent-soft'
                  : 'cn-text-muted hover:cn-text'
              }`}
              title="編輯內容會在停止輸入後立即寫入硬碟（也可按 Ctrl+S 立即保存）"
            >
              {saveState === 'saving' ? (
                <>
                  <Save className="w-3.5 h-3.5" />
                  存檔中…
                </>
              ) : saveState === 'dirty' ? (
                <>
                  <Save className="w-3.5 h-3.5" />
                  編輯中…
                </>
              ) : (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  已存檔
                </>
              )}
            </button>
          )}

          {/* Trash vs Archive / Reopen */}
          {isTrashed ? (
            <>
              <button
                type="button"
                onClick={() => onRestoreFromTrash(selectedCase.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold cn-accent-soft border cn-border rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                還原案件
              </button>
              <button
                type="button"
                onClick={() => onDeleteCase(selectedCase)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" />
                永久刪除
              </button>
            </>
          ) : (
            <>
              {isArchived ? (
                <button
                  type="button"
                  onClick={() => onReopenCase(selectedCase.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold cn-accent-soft border cn-border rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  重新開啟
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleArchiveAction}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 dark:text-emerald-300 dark:bg-emerald-950/40 dark:hover:bg-emerald-950/60 dark:border-emerald-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Archive className="w-3.5 h-3.5" />
                  處理後歸檔
                </button>
              )}

              <button
                type="button"
                onClick={onExportSingleCase}
                title="匯出此案件"
                className="p-1.5 cn-text-muted hover:cn-text rounded-md transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => onDeleteCase(selectedCase)}
                title="移至回收桶"
                className="p-1.5 cn-text-muted hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>

      {/* Trashed Warning Banner */}
      {isTrashed && (
        <div className="px-6 py-2.5 bg-rose-50/80 border-b border-rose-200 dark:bg-rose-950/40 dark:border-rose-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-rose-800 dark:text-rose-300">
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              此案件已於 {formatTimestamp(selectedCase.deletedAt ?? selectedCase.updatedAt)} 移至回收桶（已鎖定編輯）。您可以還原或執行永久刪除。
            </span>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onRestoreFromTrash(selectedCase.id)}
              className="text-xs font-semibold text-rose-800 dark:text-rose-200 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              立即還原
            </button>
            <button
              type="button"
              onClick={() => onDeleteCase(selectedCase)}
              className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer whitespace-nowrap shrink-0"
            >
              永久刪除
            </button>
          </div>
        </div>
      )}

      {/* Archived Read-only Banner */}
      {!isTrashed && isArchived && (
        <div className="px-6 py-2.5 bg-emerald-50/70 border-b border-emerald-200 dark:bg-emerald-950/30 dark:border-emerald-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>
              此案件已於 {formatTimestamp(selectedCase.archivedAt ?? selectedCase.updatedAt)} 歸檔結案，目前鎖定編輯。
            </span>
          </div>
          <button
            type="button"
            onClick={() => onReopenCase(selectedCase.id)}
            className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 hover:underline cursor-pointer whitespace-nowrap shrink-0"
          >
            重新開啟案件
          </button>
        </div>
      )}

      {/* Scrollable Document Body */}
      <div className="flex-1 flex min-h-0">
      <div className="flex-1 min-w-0 overflow-y-auto px-5 lg:px-10 py-6">
        <div className="max-w-3xl mx-auto space-y-6">
          {/* Case Code & Timestamps */}
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs cn-text-muted">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="cn-text-secondary font-medium mr-0.5">立案編號</span>
              <input
                ref={caseCodeInputRef}
                type="text"
                disabled={isReadOnly}
                maxLength={SCHEMA_LIMITS.CASE_CODE_MAX}
                value={caseCode}
                onFocus={() => {
                  if (!isReadOnly && isDefaultAutoCode(caseCode)) {
                    setCaseCode('');
                  }
                }}
                onChange={(e) => setCaseCode(e.target.value)}
                onBlur={() => {
                  if (!caseCode.trim()) {
                    setCaseCode(selectedCase.caseCode);
                  }
                  void commitSave();
                }}
                placeholder="輸入或貼上立案編號..."
                className="font-mono tabular-nums font-semibold cn-text cn-surface-alt border cn-border rounded px-2.5 py-1 w-40 focus:outline-none focus:cn-surface disabled:bg-transparent disabled:border-transparent"
              />
              {!isReadOnly && (
                <>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handlePasteCaseCode()}
                    title="清空並從剪貼簿貼上立案編號"
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium cn-text-secondary cn-surface-alt border cn-border hover:cn-text rounded transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ClipboardPaste className="w-3 h-3 cn-accent-text" />
                    貼上
                  </button>
                  {caseCode && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleClearCaseCode}
                      title="清空立案編號以便輸入或貼上"
                      className="inline-flex items-center gap-0.5 px-1.5 py-1 text-[11px] font-medium cn-text-muted hover:cn-text cn-surface-alt border cn-border rounded transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3 h-3" />
                      清空
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="flex items-center gap-3 font-mono tabular-nums">
              <span>立案：{formatTimestamp(selectedCase.createdAt)}</span>
              <span aria-hidden="true">·</span>
              <span>更新：{formatTimestamp(selectedCase.updatedAt)}</span>
            </div>
          </div>

          {/* Subject (主旨) */}
          <div className="space-y-1.5">
            {!isReadOnly && (
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-[11px] font-medium cn-text-muted">
                  案件主旨（可組合：立案編號-料號(廠商)）
                </span>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handlePrefixCaseCodeToTitle}
                    title="複製目前立案編號並加上「-」帶入主旨開頭，方便接著貼上料號(廠商)"
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium cn-accent-soft border cn-border hover:opacity-90 rounded transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Copy className="w-3 h-3" />
                    帶入「編號-」
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handlePasteTitle()}
                    title={
                      title.endsWith('-')
                        ? '直接將剪貼簿內容接續貼在「-」後方（組成 立案編號-料號(廠商)）'
                        : '清空主旨並貼上剪貼簿文字'
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium cn-text-secondary cn-surface-alt border cn-border hover:cn-text rounded transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ClipboardPaste className="w-3 h-3 cn-accent-text" />
                    {title.endsWith('-') ? '貼上料號' : '貼上'}
                  </button>
                  {title && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={handleClearTitle}
                      title="清空主旨以便重新輸入或貼上"
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[11px] font-medium cn-text-muted hover:cn-text cn-surface-alt border cn-border rounded transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <X className="w-3 h-3" />
                      清空
                    </button>
                  )}
                </div>
              </div>
            )}

            <input
              ref={titleInputRef}
              type="text"
              disabled={isReadOnly}
              maxLength={SCHEMA_LIMITS.CASE_TITLE_MAX}
              value={title}
              onFocus={() => {
                if (
                  !isReadOnly &&
                  (title === '新立案案件' || title === '未命名立案') &&
                  !customerIssue.trim() &&
                  !content.trim()
                ) {
                  setTitle('');
                }
              }}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => void commitSave()}
              placeholder="輸入案件主旨（例如：A2026121507-CMS80F2617[SSOP24]）..."
              className="w-full text-2xl font-bold tracking-tight cn-text placeholder:cn-text-muted placeholder:opacity-50 bg-transparent border-none focus:outline-none disabled:opacity-80"
            />

            {headerClipboardNotice && (
              <p className="text-[11px] cn-accent-text">{headerClipboardNotice}</p>
            )}
          </div>

          {/* Tag Manager */}
          <div className="flex flex-wrap items-center gap-2 pb-4 border-b cn-border">
            <span className="text-xs cn-text-muted inline-flex items-center gap-1 mr-1">
              <Hash className="w-3.5 h-3.5" />
              標籤
            </span>
            {tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 text-xs font-medium cn-text-secondary cn-surface-alt border cn-border px-2 py-1 rounded-md"
              >
                #{tag}
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={() => handleRemoveTag(tag)}
                    className="cn-text-muted hover:cn-text cursor-pointer"
                    aria-label={`移除標籤 ${tag}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </span>
            ))}

            {!isReadOnly && tags.length < SCHEMA_LIMITS.CASE_TAGS_MAX && (
              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  list="existing-tags-list"
                  value={newTagInput}
                  maxLength={SCHEMA_LIMITS.CASE_TAG_LEN_MAX}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddTag(newTagInput);
                    }
                  }}
                  placeholder="+ 新增標籤 (Enter)"
                  className="text-xs cn-text placeholder:cn-text-muted bg-transparent border border-dashed cn-border rounded-md px-2 py-1 w-32 focus:outline-none"
                />
                <datalist id="existing-tags-list">
                  {existingTags
                    .filter((t) => !tags.includes(t))
                    .map((t) => (
                      <option key={t} value={t} />
                    ))}
                </datalist>
              </div>
            )}
          </div>

          {/* Customer Issue Box (客戶問題框) */}
          <div>
            <label
              htmlFor="customer-issue-input"
              className="block text-xs font-semibold cn-text-secondary mb-2"
            >
              客戶問題
            </label>
            <textarea
              id="customer-issue-input"
              disabled={isReadOnly}
              maxLength={SCHEMA_LIMITS.CUSTOMER_ISSUE_MAX}
              value={customerIssue}
              onChange={(e) => setCustomerIssue(e.target.value)}
              onBlur={() => void commitSave()}
              placeholder="填寫客戶反映的問題、需求或詢問重點..."
              rows={3}
              className="w-full p-3.5 cn-editor-prose cn-text placeholder:cn-text-muted placeholder:opacity-50 cn-surface-alt border cn-border rounded-xl focus:outline-none focus:cn-surface resize-y disabled:opacity-80"
            />
          </div>

          {/* Content Quick Tools */}
          <div>
            <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
              <label className="text-xs font-semibold cn-text-muted">
                處理內容與簡易紀錄（可 Ctrl+V 貼上截圖、網址或程式碼，點連結即開啟）
              </label>

              {!isReadOnly && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleInsertTimestamp}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium cn-text-secondary cn-surface-alt border cn-border hover:opacity-90 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Clock className="w-3.5 h-3.5 cn-accent-text" />
                    插入時間紀錄
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium cn-text-secondary cn-surface-alt border cn-border hover:opacity-90 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <ImagePlus className="w-3.5 h-3.5 cn-accent-text" />
                    上傳圖片
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLinkForm((v) => !v)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium cn-text-secondary cn-surface-alt border cn-border hover:opacity-90 rounded-md transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Link2 className="w-3.5 h-3.5 cn-accent-text" />
                    新增連結
                  </button>
                </div>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFileChange}
              className="hidden"
            />

            {showLinkForm && !isReadOnly && (
              <form
                onSubmit={handleAddLinkSubmit}
                className="mb-2 p-3 cn-surface-alt border cn-border rounded-xl flex flex-wrap items-center gap-2"
              >
                <input
                  type="text"
                  autoFocus
                  required
                  maxLength={SCHEMA_LIMITS.LINK_URL_MAX}
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="網址 https://..."
                  className="flex-[2] min-w-[220px] px-3 py-1.5 text-sm cn-surface border cn-border cn-text rounded-lg focus:outline-none"
                />
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.LINK_LABEL_MAX}
                  value={linkLabel}
                  onChange={(e) => setLinkLabel(e.target.value)}
                  placeholder="顯示文字（選填，空白則顯示網址）"
                  className="flex-1 min-w-[160px] px-3 py-1.5 text-sm cn-surface border cn-border cn-text rounded-lg focus:outline-none"
                />
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer whitespace-nowrap"
                >
                  插入連結
                </button>
                <button
                  type="button"
                  onClick={() => setShowLinkForm(false)}
                  className="px-2.5 py-1.5 text-xs cn-text-muted hover:opacity-80 cursor-pointer"
                >
                  取消
                </button>
              </form>
            )}

            {(mediaBusy || mediaNotice) && (
              <div className="mb-2 px-3 py-2 rounded-lg cn-accent-soft border cn-border text-xs">
                {mediaBusy ? '正在壓縮並插入圖片...' : mediaNotice}
              </div>
            )}

            <div
              className={`w-full p-4 cn-surface-alt border cn-border rounded-xl focus-within:cn-surface ${
                isReadOnly ? 'opacity-80' : ''
              }`}
            >
              <RichContentEditor
                key={selectedCase.id}
                ref={contentEditorRef}
                initialContent={selectedCase.content}
                editable={!isReadOnly}
                toolbar
                highlightQuery={highlightQuery}
                placeholder="在此記錄案件細節、處理進度與重點備註...（可貼上截圖、網址；按「插入時間紀錄」快速登記處理時間）"
                onChange={setContent}
                onBlur={() => void commitSave()}
                onImageBusy={setMediaBusy}
                onImageNotice={setMediaNotice}
              />
            </div>
          </div>

          {/* ---------------------------------------------------------------- */}
          {/* Extra Tasks Section (額外任務編輯 / 添加 / 搬移 / 刪除)          */}
          {/* ---------------------------------------------------------------- */}
          <section className="pt-5 border-t cn-border">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold cn-text">額外任務追蹤</h3>
                <span className="font-mono tabular-nums text-xs cn-text-muted">
                  {doneTaskCount}/{sortedTasks.length}
                </span>
              </div>
            </div>

            {/* Add Task Input */}
            {!isTrashed && (
              <form onSubmit={handleAddTaskSubmit} className="flex items-center gap-2 mb-3">
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.TASK_TITLE_MAX}
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="+ 輸入任務內容並按 Enter 新增..."
                  className="flex-1 px-3 py-2 text-sm border cn-border rounded-lg cn-surface-alt cn-text placeholder:cn-text-muted focus:cn-surface focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!newTaskTitle.trim()}
                  className="inline-flex items-center gap-1 px-3.5 py-2 text-xs font-semibold text-white cn-accent-bg disabled:opacity-40 rounded-lg transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  添加任務
                </button>
              </form>
            )}

            {sortedTasks.length > 0 ? (
              <div className="divide-y cn-border border rounded-xl overflow-hidden cn-surface">
                {sortedTasks.map((task, idx) => {
                  const isEditing = editingTaskId === task.id;
                  return (
                    <div
                      key={task.id}
                      className="group flex items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-slate-500/5 transition-colors"
                    >
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <button
                          type="button"
                          disabled={isTrashed}
                          onClick={() => onToggleTask(task.id, !task.completed)}
                          className={`w-4.5 h-4.5 rounded flex items-center justify-center border transition-colors shrink-0 ${
                            isTrashed ? 'opacity-60 cursor-default' : 'cursor-pointer'
                          } ${
                            task.completed
                              ? 'bg-emerald-600 border-emerald-600 text-white'
                              : 'cn-border cn-surface'
                          }`}
                          aria-label={task.completed ? '標記未完成' : '標記已完成'}
                        >
                          {task.completed && <Check className="w-3 h-3" />}
                        </button>

                        {isEditing ? (
                          <form
                            className="flex-1 flex items-center gap-2"
                            onSubmit={async (e) => {
                              e.preventDefault();
                              if (editingTaskValue.trim()) {
                                await onUpdateTaskTitle(task.id, editingTaskValue.trim());
                              }
                              setEditingTaskId(null);
                            }}
                          >
                            <input
                              type="text"
                              autoFocus
                              maxLength={SCHEMA_LIMITS.TASK_TITLE_MAX}
                              value={editingTaskValue}
                              onChange={(e) => setEditingTaskValue(e.target.value)}
                              className="flex-1 px-2.5 py-1 text-sm border cn-border cn-surface cn-text rounded focus:outline-none"
                            />
                            <button
                              type="submit"
                              className="px-2.5 py-1 text-xs font-semibold text-white cn-accent-bg rounded cursor-pointer"
                            >
                              儲存
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingTaskId(null)}
                              className="px-2 py-1 text-xs cn-text-muted hover:cn-text cursor-pointer"
                            >
                              取消
                            </button>
                          </form>
                        ) : (
                          <span
                            onDoubleClick={() => {
                              if (isTrashed) return;
                              setEditingTaskId(task.id);
                              setEditingTaskValue(task.title);
                            }}
                            className={`text-sm truncate ${
                              task.completed ? 'line-through cn-text-muted' : 'cn-text'
                            }`}
                          >
                            {task.title}
                          </span>
                        )}
                      </div>

                      {!isEditing && !isTrashed && (
                        <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity shrink-0">
                          <button
                            type="button"
                            disabled={idx === 0}
                            onClick={() =>
                              onSwapTaskOrder(
                                { id: task.id, sortOrder: task.sortOrder },
                                {
                                  id: sortedTasks[idx - 1].id,
                                  sortOrder: sortedTasks[idx - 1].sortOrder,
                                }
                              )
                            }
                            title="上移"
                            className="p-1 rounded cn-text-muted hover:cn-text disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={idx === sortedTasks.length - 1}
                            onClick={() =>
                              onSwapTaskOrder(
                                { id: task.id, sortOrder: task.sortOrder },
                                {
                                  id: sortedTasks[idx + 1].id,
                                  sortOrder: sortedTasks[idx + 1].sortOrder,
                                }
                              )
                            }
                            title="下移"
                            className="p-1 rounded cn-text-muted hover:cn-text disabled:opacity-25 cursor-pointer"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTaskId(task.id);
                              setEditingTaskValue(task.title);
                            }}
                            title="編輯任務"
                            className="p-1 rounded cn-text-muted hover:cn-accent-text cursor-pointer"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onOpenMoveTaskModal(task)}
                            title="搬移任務至其他案件"
                            className="p-1 rounded cn-text-muted hover:cn-accent-text cursor-pointer"
                          >
                            <FolderInput className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteTask(task.id)}
                            title="刪除任務"
                            className="p-1 rounded cn-text-muted hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="px-4 py-4 border border-dashed cn-border rounded-xl text-xs cn-text-muted flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 cn-text-muted shrink-0" />
                <span>目前尚無額外任務，上方可快速添加待辦項目並支援編輯、排序與跨案件搬移。</span>
              </div>
            )}
          </section>

          <RelatedCasesSection
            currentCase={selectedCase}
            related={relatedCases}
            allCases={allCases}
            notebooks={notebooks}
            activeId={relatedView?.id ?? null}
            canEdit={!isTrashed}
            onShow={(id) => setRelatedViewId((prev) => (prev === id ? null : id))}
            onAdd={(ids) => onAddRelated(selectedCase.id, ids)}
            onRemove={async (id) => {
              if (relatedViewId === id) setRelatedViewId(null);
              await onRemoveRelated(selectedCase.id, id);
            }}
          />

          <div className="pb-8" />
        </div>
      </div>
      {relatedView && (
        <RelatedCasePanel
          highlightQuery={highlightQuery}
          relatedCase={relatedView}
          tasks={tasksByCase[relatedView.id] ?? []}
          notebooks={notebooks}
          onClose={() => setRelatedViewId(null)}
          onOpen={(id) => {
            setRelatedViewId(null);
            onOpenCase(id);
          }}
        />
      )}
      </div>
    </main>
  );
}
