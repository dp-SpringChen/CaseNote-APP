import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Download,
  FolderCheck,
  FolderOpen,
  HardDrive,
  Package,
  Palette,
  RotateCcw,
  Save,
  ShieldCheck,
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
  queryDirectoryPermission,
  requestDirectoryPermission,
  saveDirectoryHandle,
  saveLocalBackupSnapshot,
  writeFileToDirectory,
  writeViaLocalBridge,
  type LocalBackupEntry,
  type LocalBridgeStatus,
} from '../utils/localFsSync';
import { downloadBlobFile, downloadTextFile } from '../utils/exportCases';
import { APP_RELEASE_DATE, APP_VERSION } from '../version';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  preferences: UserPreferences;
  onUpdatePreferences: (next: UserPreferences) => void;
  dataDirHandle: FileSystemDirectoryHandle | null;
  backupDirHandle: FileSystemDirectoryHandle | null;
  onChangeDataDirHandle: (h: FileSystemDirectoryHandle | null) => void;
  onChangeBackupDirHandle: (h: FileSystemDirectoryHandle | null) => void;
  localBridge: LocalBridgeStatus;
  lastDataSyncMsg: string | null;
  lastBackupSyncMsg: string | null;
  onNotifyDataWritten: (msg: string) => void;
  onNotifyBackupWritten: (msg: string) => void;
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

const SAVE_INTERVAL_PRESETS = [
  { sec: 1, label: '1 秒 (即時)' },
  { sec: 2, label: '2 秒' },
  { sec: 5, label: '5 秒' },
  { sec: 10, label: '10 秒' },
  { sec: 30, label: '30 秒' },
  { sec: 60, label: '1 分鐘' },
  { sec: 180, label: '3 分鐘' },
  { sec: 300, label: '5 分鐘' },
];

const BACKUP_INTERVAL_PRESETS = [
  { min: 0, label: '僅手動' },
  { min: 1, label: '每 1 分鐘' },
  { min: 5, label: '每 5 分鐘' },
  { min: 10, label: '每 10 分鐘' },
  { min: 30, label: '每 30 分鐘' },
  { min: 60, label: '每 60 分鐘' },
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
  localBridge,
  lastDataSyncMsg,
  lastBackupSyncMsg,
  onNotifyDataWritten,
  onNotifyBackupWritten,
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

  const [dataPerm, setDataPerm] = useState<'granted' | 'prompt' | 'denied' | 'none'>('none');
  const [backupPerm, setBackupPerm] = useState<'granted' | 'prompt' | 'denied' | 'none'>('none');

  // Custom interval input
  const [customVal, setCustomVal] = useState<string>('2');
  const [customUnit, setCustomUnit] = useState<'sec' | 'min'>('sec');

  const refreshSnapshots = async () => {
    const list = await listLocalBackupSnapshots();
    setSnapshots(list);
  };

  const refreshPermissions = async () => {
    const [dp, bp] = await Promise.all([
      queryDirectoryPermission(dataDirHandle),
      queryDirectoryPermission(backupDirHandle),
    ]);
    setDataPerm(dp);
    setBackupPerm(bp);
  };

  useEffect(() => {
    if (open) {
      setFsMessage(null);
      void refreshSnapshots();
      void refreshPermissions();
      const sec = preferences.autoSaveIntervalSec || 2;
      if (sec >= 60 && sec % 60 === 0) {
        setCustomVal(String(sec / 60));
        setCustomUnit('min');
      } else {
        setCustomVal(String(sec));
        setCustomUnit('sec');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dataDirHandle, backupDirHandle]);

  if (!open) return null;

  const makeTimestampStamp = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    const h = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');
    const s = String(now.getSeconds()).padStart(2, '0');
    return { now, stamp: `${y}${m}${d}-${h}${min}${s}` };
  };

  const handleApplyCustomInterval = () => {
    const n = Math.max(1, Math.round(Number(customVal) || 1));
    const sec = customUnit === 'min' ? Math.min(3600, n * 60) : Math.min(3600, n);
    onUpdatePreferences({ ...preferences, autoSaveIntervalSec: sec });
    setFsMessage({
      type: 'ok',
      text: `已設定編輯時每 ${
        sec >= 60 && sec % 60 === 0 ? `${sec / 60} 分鐘` : `${sec} 秒`
      } 自動儲存一次（並全程開啟即時防當機草稿保護）。`,
    });
  };

  const handleWriteDataNow = async (overrideHandle?: FileSystemDirectoryHandle | null) => {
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
      const handle = overrideHandle ?? dataDirHandle;
      const targetPath = preferences.dataPathHint.trim();
      const wroteMessages: string[] = [];

      if (localBridge.available && targetPath) {
        const res = await writeViaLocalBridge(targetPath, 'casenote-data.json', json);
        if (!res.ok) {
          throw new Error(res.error || '本機資料路徑寫入失敗');
        }
        wroteMessages.push(res.fullPath || `${targetPath}/casenote-data.json`);
      }

      if (handle) {
        await writeFileToDirectory(handle, 'casenote-data.json', json);
        setDataPerm('granted');
        wroteMessages.push(`授權資料夾「${handle.name}/casenote-data.json」`);
      }

      if (wroteMessages.length > 0) {
        const msg = `已寫入資料至：${wroteMessages.join(' 與 ')}`;
        onNotifyDataWritten(msg);
        setFsMessage({ type: 'ok', text: msg });
      } else {
        downloadTextFile('casenote-data.json', json, 'application/json;charset=utf-8');
        setFsMessage({
          type: 'warn',
          text: '尚未設定本機寫入資料夾（或尚未以啟動器開啟），已改為下載 casenote-data.json 至瀏覽器下載資料夾。',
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

  const handleCreateBackupNow = async (overrideHandle?: FileSystemDirectoryHandle | null) => {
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
      const { now, stamp } = makeTimestampStamp();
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

      const handle = overrideHandle ?? backupDirHandle;
      const targetPath = preferences.backupPathHint.trim();
      const wroteMessages: string[] = [];

      if (localBridge.available && targetPath) {
        const res = await writeViaLocalBridge(targetPath, filename, json);
        if (!res.ok) {
          throw new Error(res.error || '本機備份路徑寫入失敗');
        }
        wroteMessages.push(res.fullPath || `${targetPath}/${filename}`);
      }

      if (handle) {
        await writeFileToDirectory(handle, filename, json);
        setBackupPerm('granted');
        wroteMessages.push(`授權備份夾「${handle.name}/${filename}」`);
      }

      if (wroteMessages.length > 0) {
        const msg = `已建立備份至：${wroteMessages.join(' 與 ')}`;
        onNotifyBackupWritten(msg);
        setFsMessage({ type: 'ok', text: `${msg}（同時保留於本機快照紀錄）` });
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

  const handleBindFolder = async (kind: 'data' | 'backup') => {
    setFsMessage(null);
    const res = await pickLocalDirectory(kind);
    if (res.ok && res.handle) {
      if (kind === 'data') {
        onChangeDataDirHandle(res.handle);
        if (!preferences.autoLocalDataSync) {
          onUpdatePreferences({ ...preferences, autoLocalDataSync: true });
        }
        await handleWriteDataNow(res.handle);
      } else {
        onChangeBackupDirHandle(res.handle);
        await handleCreateBackupNow(res.handle);
      }
    } else if (res.reason !== 'cancelled' && res.message) {
      setFsMessage({ type: 'warn', text: res.message });
    }
  };

  const handleReauthorize = async (kind: 'data' | 'backup') => {
    const handle = kind === 'data' ? dataDirHandle : backupDirHandle;
    if (!handle) return;
    const granted = await requestDirectoryPermission(handle);
    if (granted) {
      if (kind === 'data') {
        setDataPerm('granted');
        await handleWriteDataNow(handle);
      } else {
        setBackupPerm('granted');
        await handleCreateBackupNow(handle);
      }
    } else {
      setFsMessage({ type: 'warn', text: '瀏覽器未授予資料夾寫入權限，請再試一次或改選資料夾。' });
    }
  };

  const handleClearFolder = async (kind: 'data' | 'backup') => {
    await saveDirectoryHandle(kind, null);
    if (kind === 'data') {
      onChangeDataDirHandle(null);
      setDataPerm('none');
    } else {
      onChangeBackupDirHandle(null);
      setBackupPerm('none');
    }
    setFsMessage({
      type: 'ok',
      text: `已解除${kind === 'data' ? '瀏覽器資料' : '瀏覽器備份'}資料夾授權綁定`,
    });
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
          <div className="flex items-center gap-4 flex-wrap">
            <div>
              <h2 className="text-base font-semibold cn-text inline-flex items-center gap-2">
                系統與工作區設定
                <span className="text-xs font-mono font-normal cn-text-muted">
                  v{APP_VERSION} ({APP_RELEASE_DATE})
                </span>
              </h2>
            </div>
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
                自動存檔、資料與備份路徑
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
                  <span className="leading-relaxed break-all">{fsMessage.text}</span>
                </div>
              )}

              {/* Auto-Save & Crash Protection Section */}
              <div className="p-4 rounded-xl border cn-border cn-surface-alt space-y-3.5">
                <div className="flex items-start justify-between gap-2 flex-wrap">
                  <div className="flex items-start gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-sm font-semibold cn-text">
                        即時編輯防護與自動儲存週期
                      </h3>
                      <p className="text-xs cn-text-muted mt-0.5">
                        輸入時同步留存防當機草稿，並在切換案件、關閉分頁或到達設定秒數/分鐘時自動寫入保存。
                      </p>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold cn-text-secondary mb-2">
                    <Clock className="w-3.5 h-3.5 inline mr-1 -mt-0.5" />
                    停止輸入後自動寫入間隔（目前：
                    <span className="cn-accent-text">
                      每{' '}
                      {preferences.autoSaveIntervalSec >= 60 &&
                      preferences.autoSaveIntervalSec % 60 === 0
                        ? `${preferences.autoSaveIntervalSec / 60} 分鐘`
                        : `${preferences.autoSaveIntervalSec} 秒`}
                    </span>
                    ）
                  </label>
                  <div className="flex flex-wrap gap-1.5 mb-2.5">
                    {SAVE_INTERVAL_PRESETS.map((preset) => {
                      const active = preferences.autoSaveIntervalSec === preset.sec;
                      return (
                        <button
                          key={preset.sec}
                          type="button"
                          onClick={() => {
                            onUpdatePreferences({ ...preferences, autoSaveIntervalSec: preset.sec });
                            if (preset.sec >= 60 && preset.sec % 60 === 0) {
                              setCustomVal(String(preset.sec / 60));
                              setCustomUnit('min');
                            } else {
                              setCustomVal(String(preset.sec));
                              setCustomUnit('sec');
                            }
                          }}
                          className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                            active
                              ? 'cn-accent-soft border-current font-semibold'
                              : 'cn-surface cn-border cn-text-secondary hover:opacity-90'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Custom sec/min input */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs cn-text-muted">自訂頻率：每</span>
                    <input
                      type="number"
                      min={1}
                      max={60}
                      value={customVal}
                      onChange={(e) => setCustomVal(e.target.value)}
                      className="w-16 px-2 py-1 text-xs font-mono cn-surface border cn-border rounded-md cn-text focus:outline-none"
                    />
                    <select
                      value={customUnit}
                      onChange={(e) => setCustomUnit(e.target.value as 'sec' | 'min')}
                      className="px-2 py-1 text-xs cn-surface border cn-border rounded-md cn-text focus:outline-none cursor-pointer"
                    >
                      <option value="sec">秒</option>
                      <option value="min">分鐘</option>
                    </select>
                    <button
                      type="button"
                      onClick={handleApplyCustomInterval}
                      className="px-3 py-1 text-xs font-medium cn-surface border cn-border cn-text rounded-md hover:opacity-90 cursor-pointer"
                    >
                      套用
                    </button>
                  </div>
                </div>

                {/* Auto Backup Interval */}
                <div className="pt-2 border-t cn-border">
                  <label className="block text-xs font-semibold cn-text-secondary mb-2">
                    定時自動產生備份檔至備份路徑
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {BACKUP_INTERVAL_PRESETS.map((preset) => {
                      const active = preferences.autoBackupIntervalMin === preset.min;
                      return (
                        <button
                          key={preset.min}
                          type="button"
                          onClick={() =>
                            onUpdatePreferences({
                              ...preferences,
                              autoBackupIntervalMin: preset.min,
                            })
                          }
                          className={`px-2.5 py-1 text-xs rounded-md border transition-colors cursor-pointer ${
                            active
                              ? 'cn-accent-soft border-current font-semibold'
                              : 'cn-surface cn-border cn-text-secondary hover:opacity-90'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Bridge Connection Banner */}
              <div
                className={`p-3.5 rounded-xl border text-xs flex items-start justify-between gap-3 flex-wrap ${
                  localBridge.available
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                    : 'cn-surface-alt cn-border cn-text-secondary'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="font-semibold">
                    {localBridge.available
                      ? '本機桌面硬碟直寫模式已啟用（透過啟動器執行）'
                      : '目前為純瀏覽器模式（無本機桌面橋接服務）'}
                  </div>
                  <p className="mt-0.5 opacity-90 leading-relaxed break-all">
                    {localBridge.available
                      ? `可直接指定電腦上的絕對路徑（如 D:\\CaseNote\\Data），系統會自動建立資料夾並寫入檔案。程式目錄：${localBridge.appDir}`
                      : '請使用下方「選擇本機資料夾」按鈕綁定資料夾（需在瀏覽器授權寫入），或以「啟動案卷筆記.bat」開啟即可直接依路徑寫入本機硬碟。'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadPortableZip}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer whitespace-nowrap shrink-0"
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
                      自動將最新工作區寫入 <code className="font-mono">casenote-data.json</code>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleBindFolder('data')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {dataDirHandle ? '更換授權資料夾' : '選擇本機資料夾'}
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
                  <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${
                        dataPerm === 'granted'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      <FolderCheck className="w-4 h-4 shrink-0" />
                      瀏覽器授權資料夾：{dataDirHandle.name}（
                      {dataPerm === 'granted' ? '已授權寫入' : '重啟後需重新點擊授權寫入'}）
                    </span>
                    {dataPerm !== 'granted' && (
                      <button
                        type="button"
                        onClick={() => void handleReauthorize('data')}
                        className="px-2.5 py-1 text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 dark:text-amber-200 dark:bg-amber-900/50 rounded-md cursor-pointer"
                      >
                        點擊重新授權並寫入
                      </button>
                    )}
                  </div>
                )}

                <div className="space-y-2 pt-1">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="text-[11px] font-medium cn-text-muted">
                        本機資料夾實體路徑{localBridge.available ? '（修改後點擊立即寫入即可自動建檔）' : '（僅於桌面啟動器模式直寫）'}
                      </label>
                      {localBridge.available && localBridge.defaultDataDir && (
                        <button
                          type="button"
                          onClick={() =>
                            onUpdatePreferences({
                              ...preferences,
                              dataPathHint: localBridge.defaultDataDir,
                            })
                          }
                          className="text-[11px] cn-accent-text hover:underline cursor-pointer"
                        >
                          帶入程式旁預設路徑
                        </button>
                      )}
                    </div>
                    <input
                      type="text"
                      value={preferences.dataPathHint}
                      onChange={(e) =>
                        onUpdatePreferences({ ...preferences, dataPathHint: e.target.value })
                      }
                      placeholder={
                        localBridge.defaultDataDir || '例如：D:\\CaseNote\\Data'
                      }
                      className="w-full px-3 py-1.5 text-xs font-mono cn-surface border cn-border rounded-lg cn-text focus:outline-none"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <label className="flex items-center gap-2 text-xs cn-text-secondary cursor-pointer">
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
                      <span>案件儲存或變更後自動同步寫入資料路徑</span>
                    </label>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleWriteDataNow()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cn-surface border cn-border cn-text rounded-lg hover:opacity-90 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" />
                      立即寫入資料檔
                    </button>
                  </div>
                  {lastDataSyncMsg && (
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 break-all">
                      {lastDataSyncMsg}
                    </p>
                  )}
                </div>
              </div>

              {/* Backup Folder Section */}
              <div className="p-4 rounded-xl border cn-border cn-surface-alt space-y-3">
                <div className="flex items-start justify-between gap-3 flex-wrap">
                  <div>
                    <h3 className="text-sm font-semibold cn-text">2. 本機「備份」儲存位置</h3>
                    <p className="text-xs cn-text-muted mt-0.5">
                      獨立指定備份資料夾，建立含時間戳記的完整備份檔（可與資料目錄分開存放）
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleBindFolder('backup')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer whitespace-nowrap"
                    >
                      <FolderOpen className="w-3.5 h-3.5" />
                      {backupDirHandle ? '更換授權備份夾' : '選擇本機備份夾'}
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
                  <div className="flex items-center justify-between gap-2 flex-wrap text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 font-medium ${
                        backupPerm === 'granted'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      <FolderCheck className="w-4 h-4 shrink-0" />
                      瀏覽器授權備份夾：{backupDirHandle.name}（
                      {backupPerm === 'granted' ? '已授權寫入' : '重啟後需重新點擊授權寫入'}）
                    </span>
                    {backupPerm !== 'granted' && (
                      <button
                        type="button"
                        onClick={() => void handleReauthorize('backup')}
                        className="px-2.5 py-1 text-xs font-semibold text-amber-800 bg-amber-100 hover:bg-amber-200 dark:text-amber-200 dark:bg-amber-900/50 rounded-md cursor-pointer"
                      >
                        點擊重新授權並備份
                      </button>
                    )}
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="text-[11px] font-medium cn-text-muted">
                      本機備份夾實體路徑{localBridge.available ? '（立即寫入與定時備份目標）' : '（僅於桌面啟動器模式直寫）'}
                    </label>
                    {localBridge.available && localBridge.defaultBackupDir && (
                      <button
                        type="button"
                        onClick={() =>
                          onUpdatePreferences({
                            ...preferences,
                            backupPathHint: localBridge.defaultBackupDir,
                          })
                        }
                        className="text-[11px] cn-accent-text hover:underline cursor-pointer"
                      >
                        帶入程式旁預設路徑
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={preferences.backupPathHint}
                    onChange={(e) =>
                      onUpdatePreferences({ ...preferences, backupPathHint: e.target.value })
                    }
                    placeholder={
                      localBridge.defaultBackupDir || '例如：E:\\Backups\\CaseNote'
                    }
                    className="w-full px-3 py-1.5 text-xs font-mono cn-surface border cn-border rounded-lg cn-text focus:outline-none"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 flex-wrap pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleCreateBackupNow()}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    立即建立本機備份（{cases.length} 筆案件）
                  </button>
                  {lastBackupSyncMsg && (
                    <span className="text-[11px] text-emerald-700 dark:text-emerald-300 break-all">
                      {lastBackupSyncMsg}
                    </span>
                  )}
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
                    尚未建立本機備份快照。點擊上方「立即建立本機備份」即可留存歷史還原點。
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
