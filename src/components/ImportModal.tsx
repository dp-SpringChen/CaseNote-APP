import { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileUp,
  Upload,
  X,
} from 'lucide-react';
import type { Notebook } from '../types';
import { parseImportFile, type ParsedImportBundle } from '../utils/importCases';

interface ImportModalProps {
  open: boolean;
  onClose: () => void;
  notebooks: Notebook[];
  onConfirmImport: (
    bundle: ParsedImportBundle,
    options: { fallbackNotebookId: string | null; skipDuplicateCodes: boolean }
  ) => Promise<{ importedCases: number; skippedCases: number; createdNotebooks: number }>;
}

export function ImportModal({
  open,
  onClose,
  notebooks,
  onConfirmImport,
}: ImportModalProps) {
  const [bundle, setBundle] = useState<ParsedImportBundle | null>(null);
  const [filename, setFilename] = useState<string>('');
  const [fallbackNotebookId, setFallbackNotebookId] = useState<string>(notebooks[0]?.id ?? '');
  const [skipDuplicateCodes, setSkipDuplicateCodes] = useState(true);
  const [rawPaste, setRawPaste] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<{
    importedCases: number;
    skippedCases: number;
    createdNotebooks: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  const resetState = () => {
    setBundle(null);
    setFilename('');
    setRawPaste('');
    setError(null);
    setResult(null);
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
      if (parsed.cases.length === 0) {
        setError('未在檔案中偵測到可匯入的案件資料，請確認格式是否為 CaseNote 匯出之 JSON、CSV 或 Markdown。');
        setBundle(null);
        return;
      }
      setFilename(name);
      setBundle(parsed);
    } catch (err) {
      setError(err instanceof Error ? `解析檔案失敗：${err.message}` : '解析檔案失敗');
      setBundle(null);
    }
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    loadContent(file.name, text);
    e.target.value = '';
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const text = await file.text();
    loadContent(file.name, text);
  };

  const handleRunImport = async () => {
    if (!bundle) return;
    setImporting(true);
    setError(null);
    try {
      const res = await onConfirmImport(bundle, {
        fallbackNotebookId: fallbackNotebookId || notebooks[0]?.id || null,
        skipDuplicateCodes,
      });
      setResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : '匯入寫入失敗');
    } finally {
      setImporting(false);
    }
  };

  const totalTasks = bundle?.cases.reduce((acc, c) => acc + c.tasks.length, 0) ?? 0;
  const totalLinks = bundle?.cases.reduce((acc, c) => acc + c.links.length, 0) ?? 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div className="w-full max-w-lg cn-surface border cn-border rounded-xl shadow-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b cn-border">
          <h2 className="text-base font-semibold cn-text flex items-center gap-2">
            <Upload className="w-4 h-4 cn-accent-text" />
            匯入案件與備份資料
          </h2>
          <button
            type="button"
            onClick={handleClose}
            className="p-1 rounded-md cn-text-muted hover:cn-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,.csv,.md,.txt"
            onChange={handleFilePick}
            className="hidden"
          />

          {/* Dropzone / Picker */}
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            className="border border-dashed cn-border rounded-xl p-6 text-center cn-surface-alt hover:opacity-90 transition-opacity cursor-pointer"
          >
            <FileUp className="w-7 h-7 cn-accent-text mx-auto mb-2" />
            <div className="text-sm font-semibold cn-text">
              {filename ? `已載入：${filename}` : '點擊選擇或拖曳檔案至此處匯入'}
            </div>
            <p className="text-xs cn-text-muted mt-1">
              支援 JSON 完整備份 / 案件檔、Excel CSV（.csv）與 Markdown（.md）
            </p>
          </div>

          {/* Or paste raw text */}
          {!bundle && !result && (
            <div>
              <label className="block text-xs font-semibold cn-text-secondary mb-1.5">
                或直接貼上 JSON / Markdown 內容解析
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
                      rawPaste.trim().startsWith('{') || rawPaste.trim().startsWith('[')
                        ? 'pasted.json'
                        : 'pasted.md',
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
            <div className="p-4 rounded-xl border cn-border cn-surface-alt space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold cn-text">解析預覽（{bundle.format.toUpperCase()}）</span>
                <button
                  type="button"
                  onClick={resetState}
                  className="cn-text-muted hover:cn-text underline cursor-pointer"
                >
                  重新選擇檔案
                </button>
              </div>

              <div className="text-xs cn-text-secondary font-mono tabular-nums">
                偵測到 {bundle.cases.length} 筆案件 · {totalTasks} 項額外任務 · {totalLinks} 個相關連結
              </div>

              <div className="max-h-28 overflow-y-auto space-y-1 border-t cn-border pt-2">
                {bundle.cases.slice(0, 6).map((c, idx) => (
                  <div key={idx} className="text-xs cn-text truncate">
                    <span className="font-mono cn-text-muted mr-2">{c.caseCode}</span>
                    <span>{c.title || '（未填寫主旨）'}</span>
                    {c.notebookName && (
                      <span className="cn-text-muted ml-1.5">· {c.notebookName}</span>
                    )}
                  </div>
                ))}
                {bundle.cases.length > 6 && (
                  <div className="text-[11px] cn-text-muted">
                    ...以及其他 {bundle.cases.length - 6} 筆案件
                  </div>
                )}
              </div>

              {notebooks.length > 0 && (
                <div>
                  <label className="block text-xs font-semibold cn-text-secondary mb-1">
                    若資料未指定記事本，匯入至：
                  </label>
                  <select
                    value={fallbackNotebookId}
                    onChange={(e) => setFallbackNotebookId(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs cn-surface border cn-border rounded-lg cn-text focus:outline-none"
                  >
                    {notebooks.map((nb) => (
                      <option key={nb.id} value={nb.id}>
                        {nb.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <label className="flex items-center gap-2 text-xs cn-text-secondary cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipDuplicateCodes}
                  onChange={(e) => setSkipDuplicateCodes(e.target.checked)}
                />
                <span>略過已存在相同立案編號的案件</span>
              </label>

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={handleClose}
                  className="px-4 py-2 text-xs font-medium cn-text-secondary hover:opacity-80 rounded-lg cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleRunImport()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white cn-accent-bg disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {importing ? '正在匯入...' : `確認匯入 (${bundle.cases.length} 筆)`}
                </button>
              </div>
            </div>
          )}

          {result && (
            <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                匯入完成
              </div>
              <p className="text-xs cn-text-secondary">
                成功匯入 {result.importedCases} 筆案件
                {result.createdNotebooks > 0 ? `、新建 ${result.createdNotebooks} 個記事本` : ''}
                {result.skippedCases > 0 ? `、略過重複 ${result.skippedCases} 筆` : ''}。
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
