import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileUp,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { CaseRecord, Notebook } from '../types';
import { parseImportFile, type ParsedImportBundle } from '../utils/importCases';
import {
  findDuplicateCase,
  type DuplicateStrategy,
  type ImportOptions,
  type ImportResult,
} from '../services/localWorkspaceStore';

const NO_NOTEBOOK = '（檔案未指定記事本）';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  notebooks: Notebook[];
  existingCases: CaseRecord[];
  /** Desktop build takes an automatic backup right before writing. */
  backsUpBeforeImport: boolean;
  onConfirmImport: (bundle: ParsedImportBundle, options: ImportOptions) => Promise<ImportResult>;
}

interface Group {
  name: string;
  caseIdx: number[];
}

export function ImportModal({
  open,
  onClose,
  notebooks,
  existingCases,
  backsUpBeforeImport,
  onConfirmImport,
}: ImportModalProps) {
  const [bundle, setBundle] = useState<ParsedImportBundle | null>(null);
  const [filename, setFilename] = useState('');
  const [rawPaste, setRawPaste] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ImportResult | null>(null);

  const [selectedCases, setSelectedCases] = useState<Set<number>>(new Set());
  const [selectedEmptyGroups, setSelectedEmptyGroups] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [targetMode, setTargetMode] = useState<'original' | 'notebook'>('original');
  const [targetNotebookId, setTargetNotebookId] = useState('');
  const [dupStrategy, setDupStrategy] = useState<DuplicateStrategy>('skip');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const groups = useMemo<Group[]>(() => {
    if (!bundle) return [];
    const map = new Map<string, Group>();
    for (const nb of bundle.notebooks) {
      if (!map.has(nb.name)) map.set(nb.name, { name: nb.name, caseIdx: [] });
    }
    bundle.cases.forEach((c, idx) => {
      const name = c.notebookName.trim() || NO_NOTEBOOK;
      if (!map.has(name)) map.set(name, { name, caseIdx: [] });
      map.get(name)!.caseIdx.push(idx);
    });
    return Array.from(map.values());
  }, [bundle]);

  const duplicateIdx = useMemo(() => {
    const set = new Set<number>();
    bundle?.cases.forEach((c, idx) => {
      if (findDuplicateCase(c, existingCases)) set.add(idx);
    });
    return set;
  }, [bundle, existingCases]);

  if (!open) return null;

  const resetState = () => {
    setBundle(null);
    setFilename('');
    setRawPaste('');
    setError(null);
    setResult(null);
    setSelectedCases(new Set());
    setSelectedEmptyGroups(new Set());
    setExpanded(new Set());
  };

  const handleClose = () => {
    resetState();
    onClose();
  };

  const loadContent = (name: string, content: string) => {
    setError(null);
    setResult(null);
    try {
      const parsed = parseImportFile(name, content);
      if (parsed.cases.length === 0 && parsed.notebooks.length === 0) {
        setError('檔案中沒有可匯入的案件。請確認是 CaseNote 匯出的 JSON、CSV 或 Markdown 檔。');
        setBundle(null);
        return;
      }
      setFilename(name);
      setBundle(parsed);
      setSelectedCases(new Set(parsed.cases.map((_, i) => i)));
      setSelectedEmptyGroups(new Set(parsed.notebooks.map((n) => n.name)));
      setExpanded(new Set());
      setTargetNotebookId(notebooks[0]?.id ?? '');
      setTargetMode('original');
    } catch (err) {
      setError(err instanceof Error ? `檔案解析失敗：${err.message}` : '檔案解析失敗');
      setBundle(null);
    }
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    loadContent(file.name, await file.text());
  };

  const groupState = (g: Group): 'all' | 'some' | 'none' => {
    if (g.caseIdx.length === 0) return selectedEmptyGroups.has(g.name) ? 'all' : 'none';
    const n = g.caseIdx.filter((i) => selectedCases.has(i)).length;
    return n === 0 ? 'none' : n === g.caseIdx.length ? 'all' : 'some';
  };

  const toggleGroup = (g: Group) => {
    const on = groupState(g) !== 'all';
    if (g.caseIdx.length === 0) {
      setSelectedEmptyGroups((prev) => {
        const next = new Set(prev);
        if (on) next.add(g.name);
        else next.delete(g.name);
        return next;
      });
      return;
    }
    setSelectedCases((prev) => {
      const next = new Set(prev);
      for (const i of g.caseIdx) {
        if (on) next.add(i);
        else next.delete(i);
      }
      return next;
    });
    if (g.name !== NO_NOTEBOOK) {
      setSelectedEmptyGroups((prev) => {
        const next = new Set(prev);
        if (on) next.add(g.name);
        else next.delete(g.name);
        return next;
      });
    }
  };

  const toggleCase = (idx: number) => {
    setSelectedCases((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const setAll = (on: boolean) => {
    if (!bundle) return;
    setSelectedCases(on ? new Set(bundle.cases.map((_, i) => i)) : new Set());
    setSelectedEmptyGroups(on ? new Set(bundle.notebooks.map((n) => n.name)) : new Set());
  };

  const selectedIdx = bundle ? bundle.cases.map((_, i) => i).filter((i) => selectedCases.has(i)) : [];
  const selectedDupCount = selectedIdx.filter((i) => duplicateIdx.has(i)).length;
  const selectedNbNames = new Set<string>([
    ...selectedEmptyGroups,
    ...selectedIdx.map((i) => bundle!.cases[i].notebookName.trim()).filter(Boolean),
  ]);
  const newNotebookNames =
    targetMode === 'original'
      ? Array.from(selectedNbNames).filter((n) => !notebooks.some((nb) => nb.name.trim() === n))
      : [];
  const hasUnassigned = selectedIdx.some((i) => !bundle!.cases[i].notebookName.trim());
  const nothingSelected = selectedIdx.length === 0 && (targetMode !== 'original' || selectedEmptyGroups.size === 0);
  const targetInvalid = targetMode === 'notebook' && !targetNotebookId;

  const handleRunImport = async () => {
    if (!bundle) return;
    setImporting(true);
    setError(null);
    try {
      const filtered: ParsedImportBundle = {
        format: bundle.format,
        notebooks: bundle.notebooks.filter((n) => selectedNbNames.has(n.name.trim())),
        cases: selectedIdx.map((i) => bundle.cases[i]),
      };
      const res = await onConfirmImport(filtered, {
        target:
          targetMode === 'notebook'
            ? { mode: 'notebook', notebookId: targetNotebookId }
            : { mode: 'original' },
        fallbackNotebookId: notebooks[0]?.id ?? null,
        duplicateStrategy: dupStrategy,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '匯入失敗，資料未變更');
    } finally {
      setImporting(false);
    }
  };

  const checkboxRef = (state: 'all' | 'some' | 'none') => (el: HTMLInputElement | null) => {
    if (el) el.indeterminate = state === 'some';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div className="w-full max-w-2xl cn-surface border cn-border rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b cn-border">
          <h2 className="text-base font-semibold cn-text flex items-center gap-2">
            <Upload className="w-4 h-4 cn-accent-text" />
            匯入案件
          </h2>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 rounded-md cn-text-muted hover:cn-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.csv,.md,.txt"
            onChange={(e) => {
              void readFile(e.target.files?.[0]);
              e.target.value = '';
            }}
            className="hidden"
          />

          {!result && (
            <div
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void readFile(e.dataTransfer?.files?.[0]);
              }}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className="border border-dashed cn-border rounded-xl p-5 text-center cn-surface-alt hover:opacity-90 transition-opacity cursor-pointer"
            >
              <FileUp className="w-7 h-7 cn-accent-text mx-auto mb-2" />
              <div className="text-sm font-semibold cn-text">
                {filename ? `已載入：${filename}（點擊可換檔）` : '點擊選擇檔案，或拖曳檔案到這裡'}
              </div>
              <p className="text-xs cn-text-muted mt-1">
                支援 CaseNote 匯出的完整資料 (.json)、舊版備份 JSON、Excel CSV 與 Markdown
              </p>
            </div>
          )}

          {!bundle && !result && (
            <div>
              <label className="block text-xs font-semibold cn-text-secondary mb-1.5">
                或直接貼上 JSON / Markdown 內容
              </label>
              <div className="flex gap-2">
                <textarea
                  rows={3}
                  value={rawPaste}
                  onChange={(e) => setRawPaste(e.target.value)}
                  placeholder="貼上匯出的 JSON 或 Markdown 文字..."
                  className="flex-1 p-2.5 text-xs font-mono cn-surface border cn-border rounded-lg cn-text focus:outline-none"
                />
                <button
                  type="button"
                  disabled={!rawPaste.trim()}
                  onClick={() =>
                    loadContent(
                      /^[[{]/.test(rawPaste.trim()) ? 'pasted.json' : 'pasted.md',
                      rawPaste
                    )
                  }
                  className="px-3 py-2 text-xs font-semibold text-white cn-accent-bg disabled:opacity-40 rounded-lg cursor-pointer self-end whitespace-nowrap"
                >
                  解析內容
                </button>
              </div>
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {bundle && !result && (
            <>
              {/* 1. What to import */}
              <section className="p-4 rounded-xl border cn-border cn-surface-alt space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold cn-text">
                    1. 選擇要匯入的內容（{bundle.format.toUpperCase()}，共 {bundle.cases.length} 筆案件）
                  </span>
                  <span className="flex gap-3">
                    <button type="button" className="cn-accent-text hover:underline cursor-pointer" onClick={() => setAll(true)}>
                      全選
                    </button>
                    <button type="button" className="cn-text-muted hover:underline cursor-pointer" onClick={() => setAll(false)}>
                      全不選
                    </button>
                  </span>
                </div>
                <div className="max-h-64 overflow-y-auto border cn-border rounded-lg cn-surface divide-y divide-[var(--cn-border,rgba(0,0,0,0.08))]">
                  {groups.map((g) => {
                    const state = groupState(g);
                    const isOpen = expanded.has(g.name);
                    return (
                      <div key={g.name}>
                        <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs">
                          <button
                            type="button"
                            disabled={g.caseIdx.length === 0}
                            onClick={() =>
                              setExpanded((prev) => {
                                const next = new Set(prev);
                                if (next.has(g.name)) next.delete(g.name);
                                else next.add(g.name);
                                return next;
                              })
                            }
                            className="cn-text-muted disabled:opacity-30 cursor-pointer"
                            aria-label="展開案件"
                          >
                            {isOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                          </button>
                          <label className="flex items-center gap-2 flex-1 min-w-0 cursor-pointer">
                            <input
                              type="checkbox"
                              ref={checkboxRef(state)}
                              checked={state === 'all'}
                              onChange={() => toggleGroup(g)}
                            />
                            <span className="font-semibold cn-text truncate">{g.name}</span>
                          </label>
                          <span className="font-mono tabular-nums cn-text-muted">
                            {g.caseIdx.filter((i) => selectedCases.has(i)).length}/{g.caseIdx.length}
                          </span>
                        </div>
                        {isOpen &&
                          g.caseIdx.map((i) => {
                            const c = bundle.cases[i];
                            return (
                              <label
                                key={i}
                                className="flex items-center gap-2 pl-9 pr-2.5 py-1 text-xs cn-text cursor-pointer"
                              >
                                <input
                                  type="checkbox"
                                  checked={selectedCases.has(i)}
                                  onChange={() => toggleCase(i)}
                                />
                                <span className="font-mono cn-text-muted shrink-0">{c.caseCode}</span>
                                <span className="truncate">{c.title || '（未填寫主旨）'}</span>
                                {duplicateIdx.has(i) && (
                                  <span className="ml-auto shrink-0 px-1.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px]">
                                    已存在
                                  </span>
                                )}
                              </label>
                            );
                          })}
                      </div>
                    );
                  })}
                </div>
              </section>

              {/* 2. Where to put it */}
              <section className="p-4 rounded-xl border cn-border cn-surface-alt space-y-2 text-xs">
                <div className="font-semibold cn-text">2. 匯入到哪個記事本</div>
                <label className="flex items-start gap-2 cn-text-secondary cursor-pointer">
                  <input
                    type="radio"
                    name="importTarget"
                    checked={targetMode === 'original'}
                    onChange={() => setTargetMode('original')}
                    className="mt-0.5"
                  />
                  <span>
                    依照原本的記事本（同名的會合併，沒有的會自動建立）
                    {newNotebookNames.length > 0 && (
                      <span className="block cn-text-muted mt-0.5">
                        將新建：{newNotebookNames.join('、')}
                      </span>
                    )}
                  </span>
                </label>
                <label className="flex items-center gap-2 cn-text-secondary cursor-pointer">
                  <input
                    type="radio"
                    name="importTarget"
                    disabled={notebooks.length === 0}
                    checked={targetMode === 'notebook'}
                    onChange={() => setTargetMode('notebook')}
                  />
                  <span>全部放進指定的記事本：</span>
                  <select
                    value={targetNotebookId}
                    disabled={notebooks.length === 0}
                    onChange={(e) => {
                      setTargetNotebookId(e.target.value);
                      setTargetMode('notebook');
                    }}
                    className="flex-1 px-2 py-1 cn-surface border cn-border rounded-md cn-text focus:outline-none"
                  >
                    {notebooks.map((nb) => (
                      <option key={nb.id} value={nb.id}>
                        {nb.name}
                      </option>
                    ))}
                  </select>
                </label>
                {targetMode === 'original' && hasUnassigned && notebooks.length > 0 && (
                  <p className="cn-text-muted">
                    檔案沒有指定記事本的案件，會放到「{notebooks[0].name}」。
                  </p>
                )}
              </section>

              {/* 3. Duplicates */}
              <section className="p-4 rounded-xl border cn-border cn-surface-alt space-y-2 text-xs">
                <div className="font-semibold cn-text">
                  3. 遇到已存在的案件（同一筆或相同立案編號）
                  <span className="ml-2 font-normal cn-text-muted">
                    已選的案件中有 {selectedDupCount} 筆已存在
                  </span>
                </div>
                {(
                  [
                    ['skip', '略過，保留現有的內容（建議）'],
                    ['overwrite', '用檔案中的內容取代現有案件（含任務、連結、附圖）'],
                    ['copy', '另外新增一份（會出現兩筆相同編號）'],
                  ] as [DuplicateStrategy, string][]
                ).map(([id, label]) => (
                  <label key={id} className="flex items-center gap-2 cn-text-secondary cursor-pointer">
                    <input
                      type="radio"
                      name="dupStrategy"
                      checked={dupStrategy === id}
                      onChange={() => setDupStrategy(id)}
                    />
                    {label}
                  </label>
                ))}
              </section>

              {backsUpBeforeImport && (
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  匯入前會自動備份目前的資料；如果結果不如預期，可以在「設定 → 資料與備份」還原。
                </p>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 text-xs font-medium cn-text-secondary hover:opacity-80 rounded-lg cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={importing || nothingSelected || targetInvalid}
                  onClick={() => void handleRunImport()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white cn-accent-bg disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {importing ? '正在匯入...' : `匯入 ${selectedIdx.length} 筆案件`}
                </button>
              </div>
            </>
          )}

          {result && (
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                匯入完成
              </div>
              <p className="text-xs cn-text-secondary">
                新增 {result.importedCases} 筆案件
                {result.overwrittenCases > 0 ? `、取代 ${result.overwrittenCases} 筆` : ''}
                {result.skippedCases > 0 ? `、略過已存在的 ${result.skippedCases} 筆` : ''}
                {result.createdNotebooks > 0 ? `、新建 ${result.createdNotebooks} 個記事本` : ''}。
              </p>
              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer"
                >
                  完成
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
