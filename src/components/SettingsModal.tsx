import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  FolderCheck,
  FolderOpen,
  HardDrive,
  Package,
  Palette,
  RotateCcw,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  DEFAULT_PREFERENCES,
  type AccentColor,
  type CaseLink,
  type CaseMedia,
  type CaseRecord,
  type CaseTask,
  type FontFamilyOption,
  type Notebook,
  type ThemeMode,
  type UserPreferences,
} from '../types';
import {
  buildFullWorkspaceBackupJson,
  buildPortableDataZipBlob,
  deleteLocalBackupSnapshot,
  listLocalBackupSnapshots,
  pickLocalDirectory,
  saveDirectoryHandle,
  saveLocalBackupSnapshot,
  writeFileToDirectory,
  type LocalBackupEntry,
} from '../utils/localFsSync';
import { downloadBlobFile, downloadTextFile } from '../utils/exportCases';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  preferences: UserPreferences;
  onUpdatePreferences: (next: UserPreferences) => void;
  dataDirHandle: FileSystemDirectoryHandle | null;
  backupDirHandle: FileSystemDirectoryHandle | null;
  onChangeDataDirHandle: (h: FileSystemDirectoryHandle | null) => void;
  onChangeBackupDirHandle: (h: FileSystemDirectoryHandle | null) => void;
  notebooks: Notebook[];
  cases: CaseRecord[];
  tasksByCase: Record<string, CaseTask[]>;
  linksByCase: Record<string, CaseLink[]>;
  mediaByCase: Record<string, CaseMedia[]>;
  onRestoreBackupJson: (jsonText: string) => Promise<void>;
}

const THEME_OPTIONS: { id: ThemeMode; label: string; desc: string; swatch: string }[] = [
  { id: 'light', label: '簡潔白晝', desc: '高對比純白紙面', swatch: 'bg-white border-slate-300' },
  { id: 'paper', label: '護眼紙張', desc: '溫潤低眩光米白', swatch: 'bg-[#f4efe6] border-[#d8cebe]' },
  { id: 'forest', label: '專注墨綠', desc: '柔和鼠尾草綠調', swatch: 'bg-[#eef3ef] border-[#c4d4c7]' },
  { id: 'dark', label: '深邃夜間', desc: '低光源沉穩深色', swatch: 'bg-slate-900 border-slate-700' },
];

const ACCENT_OPTIONS: { id: AccentColor; label: string; colorClass: string }[] = [
  { id: 'cobalt', label: '深海藍', colorClass: 'bg-blue-700' },
  { id: 'emerald', label: '森翠綠', colorClass: 'bg-emerald-700' },
  { id: 'amber', label: '琥珀棕', colorClass: 'bg-amber-700' },
  { id: 'indigo', label: '靛紫', colorClass: 'bg-indigo-700' },
  { id: 'slate', label: '石墨黑', colorClass: 'bg-slate-800' },
];

const FONT_OPTIONS: { id: FontFamilyOption; label: string; preview: string }[] = [
  { id: 'sans', label: '現代無襯線 (Noto Sans)', preview: '簡潔明朗・清晰易讀' },
  { id: 'serif', label: '經典襯線 (Noto Serif)', preview: '公文典雅・報告質感' },
  { id: 'mono', label: '等寬字體 (JetBrains Mono)', preview: '編號對齊・數據清晰' },
  { id: 'system', label: '系統預設字體', preview: '原生作業系統字型' },
];

export function SettingsModal({
  open,
  onClose,
  preferences,
  onUpdatePreferences,
  dataDirHandle,
  backupDirHandle,
  onChangeDataDirHandle,
  onChangeBackupDirHandle,
  notebooks,
  cases,
  tasksByCase,
  linksByCase,
  mediaByCase,
  onRestoreBackupJson,
}: SettingsModalProps) {
  const [activeTab, setActiveTab] = useState<'appearance' | 'storage'>('appearance');
  const [fsMessage, setFsMessage] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [snapshots, setSnapshots] = useState<LocalBackupEntry[]>([]);
  const [busy, setBusy] = useState(false);

  const refreshSnapshots = async () => {
    const list = await listLocalBackupSnapshots();
    setSnapshots(list);
  };

  useEffect(() => {
    if (open) {
      setFsMessage(null);
      void refreshSnapshots();
    }
  }, [open]);

  if (!open) return null;

  const handleBindFolder = async (kind: 'data' | 'backup') => {
    setFsMessage(null);
    const res = await pickLocalDirectory(kind);
    if (res.ok && res.handle) {
      if (kind === 'data') {
        onChangeDataDirHandle(res.handle);
      } else {
        onChangeBackupDirHandle(res.handle);
      }
      setFsMessage({
        type: 'ok',
        text: `已綁定${kind === 'data' ? '本機資料' : '本機備份'}資料夾：「${res.folderName}」`,
      });
    } else if (res.reason !== 'cancelled' && res.message) {
      setFsMessage({ type: 'warn', text: res.message });
    }
  };

  const handleClearFolder = async (kind: 'data' | 'backup') => {
    await saveDirectoryHandle(kind, null);
    if (kind === 'data') {
      onChangeDataDirHandle(null);
    } else {
      onChangeBackupDirHandle(null);
    }
    setFsMessage({
      type: 'ok',
      text: `已解除${kind === 'data' ? '本機資料' : '本機備份'}資料夾綁定`,
    });
  };

  const handleWriteDataNow = async () => {
    setBusy(true);
    setFsMessage(null);
    try {
      const json = buildFullWorkspaceBackupJson(
        notebooks,
        cases,
        tasksByCase,
        linksByCase,
        mediaByCase
      );
      if (dataDirHandle) {
        await writeFileToDirectory(dataDirHandle, 'casenote-data.json', json);
        setFsMessage({
          type: 'ok',
          text: `已將最新資料寫入「${dataDirHandle.name}/casenote-data.json」`,
        });
      } else {
        downloadTextFile('casenote-data.json', json, 'application/json;charset=utf-8');
        setFsMessage({
          type: 'ok',
          text: '已下載資料檔 casenote-data.json（若要直接寫入資料夾，請先指定本機資料夾）',
        });
      }
    } catch (err) {
      setFsMessage({
        type: 'err',
        text: err instanceof Error ? err.message : '寫入本機資料失敗',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateBackupNow = async () => {
    setBusy(true);
    setFsMessage(null);
    try {
      const json = buildFullWorkspaceBackupJson(
        notebooks,
        cases,
        tasksByCase,
        linksByCase,
        mediaByCase
      );
      const now = new Date();
      const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
        now.getDate()
      ).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(
        now.getMinutes()
      ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
      const filename = `casenote-backup-${stamp}.json`;

      // Always save a snapshot into IndexedDB local backup history
      await saveLocalBackupSnapshot({
        id: `bkp-${stamp}`,
        createdAt: now.toLocaleString('zh-TW', { hour12: false }),
        caseCount: cases.length,
        notebookCount: notebooks.length,
        jsonContent: json,
      });
      await refreshSnapshots();

      if (backupDirHandle) {
        await writeFileToDirectory(backupDirHandle, filename, json);
        setFsMessage({
          type: 'ok',
          text: `已建立備份至「${backupDirHandle.name}/${filename}」與本機快照紀錄`,
        });
      } else {
        downloadTextFile(filename, json, 'application/json;charset=utf-8');
        setFsMessage({
          type: 'ok',
          text: `已建立本機快照並下載備份檔 ${filename}`,
        });
      }
    } catch (err) {
      setFsMessage({
        type: 'err',
        text: err instanceof Error ? err.message : '建立本機備份失敗',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPortableZip = () => {
    setFsMessage(null);
    const zipBlob = buildPortableDataZipBlob(
      notebooks,
      cases,
      tasksByCase,
      linksByCase,
      mediaByCase,
      {
        dataPathHint: preferences.dataPathHint,
        backupPathHint: preferences.backupPathHint,
      }
    );
    const dateStamp = new Date().toISOString().slice(0, 10);
    downloadBlobFile(`CaseNote-Data-${dateStamp}.zip`, zipBlob);
    setFsMessage({
      type: 'ok',
      text: `已打包下載攜帶版工作區資料包 CaseNote-Data-${dateStamp}.zip（含資料、備份與附圖）`,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50">
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col cn-surface border cn-border rounded-xl shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b cn-border shrink-0">
          <div className="flex items-center gap-4">
            <h2 className="text-base font-semibold cn-text">系統與工作區設定</h2>
            <div className="flex items-center gap-1 p-0.5 cn-surface-alt rounded-lg border cn-border">
              <button
                type="button"
                onClick={() => setActiveTab('appearance')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'appearance'
                    ? 'cn-surface cn-text shadow-xs'
                    : 'cn-text-muted hover:cn-text'
                }`}
              >
                <Palette className="w-3.5 h-3.5" />
                字體、情境與色調
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('storage')}
                className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                  activeTab === 'storage'
                    ? 'cn-surface cn-text shadow-xs'
                    : 'cn-text-muted hover:cn-text'
                }`}
              >
                <HardDrive className="w-3.5 h-3.5" />
                本機資料與備份路徑
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-md cn-text-muted hover:cn-text cursor-pointer"
            aria-label="關閉設定"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {activeTab === 'appearance' ? (
            <>
              {/* Theme Mode (情境) */}
              <div>
                <div className="flex items-center justify-between mb-2.5">
                  <label className="text-xs font-semibold cn-text-secondary">
                    閱讀情境模式
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdatePreferences({
                        ...preferences,
                        themeMode: DEFAULT_PREFERENCES.themeMode,
                        accentColor: DEFAULT_PREFERENCES.accentColor,
                        fontFamily: DEFAULT_PREFERENCES.fontFamily,
                        fontSize: DEFAULT_PREFERENCES.fontSize,
                        lineHeight: DEFAULT_PREFERENCES.lineHeight,
                      })
                    }
                    className="inline-flex items-center gap-1 text-xs cn-text-muted hover:cn-text cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢復預設視覺
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {THEME_OPTIONS.map((t) => {
                    const active = preferences.themeMode === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onUpdatePreferences({ ...preferences, themeMode: t.id })}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          active
                            ? 'cn-accent-soft border-current ring-1 ring-current'
                            : 'cn-border cn-surface hover:opacity-90'
                        }`}
                      >
                        <div className={`w-full h-6 rounded-md border mb-2 ${t.swatch}`} />
                        <div className="text-xs font-semibold cn-text">{t.label}</div>
                        <div className="text-[11px] cn-text-muted mt-0.5">{t.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Accent Color (色調) */}
              <div>
                <label className="block text-xs font-semibold cn-text-secondary mb-2.5">
                  重點強調色調
                </label>
                <div className="flex flex-wrap items-center gap-2.5">
                  {ACCENT_OPTIONS.map((a) => {
                    const active = preferences.accentColor === a.id;
                    return (
                      <button
                        key={a.id}
                        type="button"
                        onClick={() => onUpdatePreferences({ ...preferences, accentColor: a.id })}
                        className={`inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                          active
                            ? 'cn-accent-soft border-current'
                            : 'cn-border cn-surface cn-text-secondary'
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded-full ${a.colorClass}`} />
                        <span>{a.label}</span>
                        {active && <Check className="w-3.5 h-3.5" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Font Family (字體) */}
              <div>
                <label className="block text-xs font-semibold cn-text-secondary mb-2.5">
                  介面與筆記字體
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {FONT_OPTIONS.map((f) => {
                    const active = preferences.fontFamily === f.id;
                    return (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => onUpdatePreferences({ ...preferences, fontFamily: f.id })}
                        className={`px-3.5 py-2.5 rounded-xl border text-left cursor-pointer transition-colors ${
                          active
                            ? 'cn-accent-soft border-current'
                            : 'cn-border cn-surface cn-text'
                        }`}
                      >
                        <div className="text-xs font-semibold">{f.label}</div>
                        <div className="text-[11px] cn-text-muted mt-0.5">{f.preview}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Font Size & Line Height (大小與行距) */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold cn-text-secondary mb-2">
                    筆記內文大小
                  </label>
                  <div className="grid grid-cols-4 gap-1.5 p-1 cn-surface-alt rounded-lg border cn-border">
                    {[
                      { size: 13, label: '小' },
                      { size: 15, label: '標準' },
                      { size: 17, label: '大' },
                      { size: 19, label: '特大' },
                    ].map((s) => (
                      <button
                        key={s.size}
                        type="button"
                        onClick={() => onUpdatePreferences({ ...preferences, fontSize: s.size })}
                        className={`py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                          preferences.fontSize === s.size
                            ? 'cn-surface cn-text shadow-xs font-semibold'
                            : 'cn-text-muted hover:cn-text'
                        }`}
                      >
                        {s.label} ({s.size})
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold cn-text-secondary mb-2">
                    閱讀行距
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 p-1 cn-surface-alt rounded-lg border cn-border">
                    {[
                      { lh: 1.5, label: '緊湊' },
                      { lh: 1.65, label: '舒適' },
                      { lh: 1.85, label: '寬鬆' },
                    ].map((l) => (
                      <button
                        key={l.lh}
                        type="button"
                        onClick={() => onUpdatePreferences({ ...preferences, lineHeight: l.lh })}
                        className={`py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors ${
                          preferences.lineHeight === l.lh
                            ? 'cn-surface cn-text shadow-xs font-semibold'
                            : 'cn-text-muted hover:cn-text'
                        }`}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Preview Box */}
              <div className="p-4 rounded-xl border cn-border cn-surface-alt">
                <div className="text-xs font-semibold cn-text-muted mb-1.5">即時閱讀預覽</div>
                <p className="cn-editor-prose cn-text">
                  [2026/12/14 23:40] 客戶反映單據列印邊界偏移，已協助調整版面設定並確認輸出正常，本案待客戶回覆後即可歸檔。
                </p>
              </div>
            </>
          ) : (
            <>
              {fsMessage && (
                <div
                  className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
                    fsMessage.type === 'ok'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : fsMessage.type === 'warn'
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                      : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
                  }`}
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{fsMessage.text}</span>
                </div>
              )}

              {/* Portable Desktop Notice & One-click ZIP */}
              <div className="p-4 rounded-xl border cn-border cn-surface-alt flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <div className="text-sm font-semibold cn-text">
                    單機免登入桌機攜帶版（本機 IndexedDB 儲存）
                  </div>
                  <p className="text-xs cn-text-muted mt-0.5">
                    無須網路與帳密登入即可使用；可一鍵打包工作區資料、附圖與備份為 ZIP 封存檔方便跨電腦攜帶。
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadPortableZip}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Package className="w-3.5 h-3.5" />
                  打包工作區資料 (.zip)
                </button>
              </div>

              {/* Data Folder Section */}
              <div className="p-4 rounded-xl border cn-border cn-surface-alt space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <h3 className="text-sm font-semibold cn-text">1. 本機「資料」儲存位置</h3>
                    <p className="text-xs cn-text-muted mt-0.5">
                      指定本機工作資料夾（寫入 <code className="font-mono">casenote-data.json</code>）
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleBindFolder('data')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {dataDirHandle ? '更換資料夾' : '選擇本機資料夾'}
                    </button>
                    {dataDirHandle && (
                      <button
                        type="button"
                        onClick={() => void handleClearFolder('data')}
                        className="px-2.5 py-1.5 text-xs cn-text-muted hover:text-red-600 cursor-pointer"
                      >
                        解除
                      </button>
                    )}
                  </div>
                </div>

                {dataDirHandle && (
                  <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                    <FolderCheck className="w-4 h-4 shrink-0" />
                    <span>目前綁定本機資料夾：{dataDirHandle.name}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-[11px] font-medium cn-text-muted mb-1">
                      自訂資料路徑備忘（選填，方便管理對應電腦路徑）
                    </label>
                    <input
                      type="text"
                      value={preferences.dataPathHint}
                      onChange={(e) =>
                        onUpdatePreferences({ ...preferences, dataPathHint: e.target.value })
                      }
                      placeholder="例如：D:\CaseNote\Data"
                      className="w-full px-3 py-1.5 text-xs font-mono cn-surface border cn-border rounded-lg cn-text focus:outline-none"
                    />
                  </div>
                  <div className="flex items-end justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs cn-text-secondary cursor-pointer pb-1.5">
                      <input
                        type="checkbox"
                        checked={preferences.autoLocalDataSync}
                        onChange={(e) =>
                          onUpdatePreferences({
                            ...preferences,
                            autoLocalDataSync: e.target.checked,
                          })
                        }
                      />
                      <span>案件變更時自動寫入本機資料夾</span>
                    </label>
                  </div>
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleWriteDataNow()}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cn-surface border cn-border cn-text rounded-lg hover:opacity-90 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    立即輸出資料檔至本機路徑
                  </button>
                </div>
              </div>

              {/* Backup Folder Section */}
              <div className="p-4 rounded-xl border cn-border cn-surface-alt space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <h3 className="text-sm font-semibold cn-text">2. 本機「備份」儲存位置</h3>
                    <p className="text-xs cn-text-muted mt-0.5">
                      獨立指定備份資料夾，每次建立含時間戳記的完整備份檔（可與資料目錄分開存放）
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleBindFolder('backup')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {backupDirHandle ? '更換備份夾' : '選擇本機備份夾'}
                    </button>
                    {backupDirHandle && (
                      <button
                        type="button"
                        onClick={() => void handleClearFolder('backup')}
                        className="px-2.5 py-1.5 text-xs cn-text-muted hover:text-red-600 cursor-pointer"
                      >
                        解除
                      </button>
                    )}
                  </div>
                </div>

                {backupDirHandle && (
                  <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 font-medium">
                    <FolderCheck className="w-4 h-4 shrink-0" />
                    <span>目前綁定備份資料夾：{backupDirHandle.name}</span>
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium cn-text-muted mb-1">
                    自訂備份路徑備忘（選填）
                  </label>
                  <input
                    type="text"
                    value={preferences.backupPathHint}
                    onChange={(e) =>
                      onUpdatePreferences({ ...preferences, backupPathHint: e.target.value })
                    }
                    placeholder="例如：E:\Backups\CaseNote"
                    className="w-full px-3 py-1.5 text-xs font-mono cn-surface border cn-border rounded-lg cn-text focus:outline-none"
                  />
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCreateBackupNow()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    立即建立本機備份快照（{cases.length} 筆案件）
                  </button>
                </div>
              </div>

              {/* IndexedDB Local Snapshot History */}
              <div>
                <h3 className="text-xs font-semibold cn-text-secondary mb-2">
                  瀏覽器本機備份快照歷史（IndexedDB 離線保存，最近 20 筆）
                </h3>
                {snapshots.length > 0 ? (
                  <div className="divide-y cn-border border rounded-xl overflow-hidden cn-surface">
                    {snapshots.map((snap) => (
                      <div
                        key={snap.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono tabular-nums font-medium cn-text">
                            {snap.createdAt}
                          </div>
                          <div className="cn-text-muted">
                            {snap.notebookCount} 個記事本 · {snap.caseCount} 筆案件
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusy(true);
                              setFsMessage(null);
                              try {
                                await onRestoreBackupJson(snap.jsonContent);
                                setFsMessage({
                                  type: 'ok',
                                  text: `已從「${snap.createdAt}」快照成功還原匯入案件資料`,
                                });
                              } catch (err) {
                                setFsMessage({
                                  type: 'err',
                                  text: err instanceof Error ? err.message : '從快照還原失敗',
                                });
                              } finally {
                                setBusy(false);
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium cn-accent-soft rounded-md cursor-pointer disabled:opacity-50"
                            title="從此快照匯入還原案件"
                          >
                            <Upload className="w-3 h-3" />
                            還原匯入
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadTextFile(
                                `${snap.id}.json`,
                                snap.jsonContent,
                                'application/json;charset=utf-8'
                              )
                            }
                            className="p-1.5 cn-text-muted hover:cn-text rounded cursor-pointer"
                            title="下載此備份檔"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteLocalBackupSnapshot(snap.id);
                              await refreshSnapshots();
                            }}
                            className="p-1.5 cn-text-muted hover:text-red-600 rounded cursor-pointer"
                            title="刪除此快照"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs cn-text-muted">
                    尚未建立本機備份快照。點擊上方「立即建立本機備份快照」即可留存歷史還原點。
                  </p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
