import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Database,
  FolderOpen,
  HardDriveDownload,
  History,
  RotateCcw,
  Save,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {
  BackupEntry,
  BackupKind,
  BackupSettings,
  BackupStatus,
  DesktopApi,
  DesktopInfo,
} from '../desktop/desktopApi';

const KIND_LABEL: Record<BackupKind, string> = {
  auto: '定時',
  daily: '每日',
  exit: '關閉時',
  manual: '手動',
  'pre-upgrade': '更新前',
  'pre-import': '匯入前',
  'pre-restore': '還原前',
};

const INTERVALS = [10, 30, 60, 120];

function fmtSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function fmtTime(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('zh-TW', { hour12: false });
}

interface Props {
  api: DesktopApi;
}

export function DesktopDataPanel({ api }: Props) {
  const [info, setInfo] = useState<DesktopInfo | null>(null);
  const [settings, setSettings] = useState<BackupSettings | null>(null);
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [list, setList] = useState<BackupEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmRestore, setConfirmRestore] = useState<BackupEntry | null>(null);
  const [showAll, setShowAll] = useState(false);

  const refresh = useCallback(async () => {
    const [i, s, st, l] = await Promise.all([
      api.getInfo(),
      api.backup.getSettings(),
      api.backup.status(),
      api.backup.list(),
    ]);
    setInfo(i);
    setSettings(s);
    setStatus(st);
    setList(l);
  }, [api]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const run = async (fn: () => Promise<string>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage({ ok: true, text: await fn() });
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(false);
      void refresh();
    }
  };

  const handleBackupNow = () =>
    run(async () => {
      const e = await api.backup.create('manual');
      return e ? `已建立備份：${e.name}（已驗證可正常開啟）` : '目前沒有資料可備份';
    });

  const handleChooseSecondary = () =>
    run(async () => {
      const dir = await api.backup.chooseSecondaryDir();
      if (!dir) return '未變更異地備份位置';
      await api.backup.setSettings({ secondaryDir: dir });
      await api.backup.create('manual');
      return `之後每次備份都會同時複製一份到：${dir}`;
    });

  const handleRestore = async (entry: BackupEntry) => {
    setConfirmRestore(null);
    setBusy(true);
    setMessage(null);
    try {
      await api.backup.restore(entry.name);
      window.location.reload();
    } catch (err) {
      setMessage({ ok: false, text: `還原失敗，資料未變更：${err instanceof Error ? err.message : String(err)}` });
      setBusy(false);
      void refresh();
    }
  };

  const shown = showAll ? list : list.slice(0, 12);

  return (
    <div className="space-y-5">
      {message && (
        <div
          className={`p-3 rounded-lg border text-xs flex items-start gap-2 ${
            message.ok
              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
              : 'bg-red-500/10 border-red-500/30 text-red-700 dark:text-red-300'
          }`}
        >
          {message.ok ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />}
          <span className="leading-relaxed break-all">{message.text}</span>
        </div>
      )}

      {/* Data location */}
      <section className="p-4 rounded-xl border cn-border cn-surface-alt space-y-2.5">
        <div className="flex items-start gap-2">
          <Database className="w-4 h-4 cn-accent-text shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold cn-text">資料存放位置</h3>
            <p className="text-xs cn-text-muted mt-0.5 leading-relaxed">
              所有案件都存在程式旁邊的 CaseNoteData 資料夾。每次修改都會立即寫入硬碟（交易式寫入，斷電也不會寫壞一半）。更新程式時只要替換 exe，這個資料夾不會被動到。
            </p>
          </div>
        </div>
        <div className="text-xs font-mono cn-text break-all p-2 rounded-md cn-surface border cn-border">
          {info?.dbPath ?? '…'}
        </div>
        <div className="flex items-center justify-between flex-wrap gap-2 text-xs cn-text-muted">
          <span>
            檔案大小 {info ? fmtSize(info.dbSizeBytes) : '—'} · 資料結構 v{info?.schemaVersion ?? '—'} · 程式 v
            {info?.appVersion ?? '—'}
          </span>
          <button
            type="button"
            onClick={() => void api.openFolder('data')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 font-medium cn-surface border cn-border cn-text rounded-lg hover:opacity-90 cursor-pointer"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            開啟資料夾
          </button>
        </div>
      </section>

      {/* Automatic backup */}
      <section className="p-4 rounded-xl border cn-border cn-surface-alt space-y-3">
        <div className="flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold cn-text">自動備份</h3>
            <p className="text-xs cn-text-muted mt-0.5 leading-relaxed">
              下列時機會自動備份，而且每份備份都會先檢查能正常開啟才保留：
            </p>
            <ul className="text-xs cn-text-secondary mt-1.5 space-y-0.5 list-disc pl-4">
              <li>每天第一次開啟程式時</li>
              <li>使用中，每隔設定的時間（只在資料有變動時才備份）</li>
              <li>關閉程式時（有變動才備份）</li>
              <li>程式更新後第一次開啟、匯入資料前、還原備份前</li>
            </ul>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap text-xs">
          <span className="cn-text-secondary font-semibold">使用中備份間隔：</span>
          {INTERVALS.map((m) => (
            <button
              key={m}
              type="button"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await api.backup.setSettings({ intervalMin: m });
                  return `已改為每 ${m >= 60 ? `${m / 60} 小時` : `${m} 分鐘`}備份一次`;
                })
              }
              className={`px-2.5 py-1 rounded-md border transition-colors cursor-pointer ${
                settings?.intervalMin === m
                  ? 'cn-accent-soft border-current font-semibold'
                  : 'cn-surface cn-border cn-text-secondary hover:opacity-90'
              }`}
            >
              {m >= 60 ? `${m / 60} 小時` : `${m} 分鐘`}
            </button>
          ))}
        </div>

        <div className="text-xs cn-text-secondary space-y-1 p-2.5 rounded-md cn-surface border cn-border">
          <div>
            最近一次備份：<span className="font-mono">{fmtTime(status?.lastBackupAt ?? null)}</span>
            {status?.pendingChanges && <span className="ml-2 cn-text-muted">（之後有新的修改，會在下次備份時保存）</span>}
          </div>
          <div className="cn-text-muted">
            保留規則：最近 48 份全部保留，再加上最近 30 天每天 1 份、最近 12 個月每月 1 份；手動備份永遠不會自動刪除。
          </div>
          {status?.lastError && <div className="text-red-600 dark:text-red-400">{status.lastError}</div>}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-semibold cn-text-secondary">異地備份（建議設定）</div>
          <p className="text-xs cn-text-muted leading-relaxed">
            另外指定一個資料夾，例如 OneDrive／Google 雲端硬碟同步資料夾、另一顆硬碟或 NAS。每份備份都會再複製一份過去，電腦硬碟故障時也不怕。
          </p>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="flex-1 min-w-[200px] text-xs font-mono break-all p-2 rounded-md cn-surface border cn-border cn-text">
              {settings?.secondaryDir || '（尚未設定）'}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleChooseSecondary()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cn-surface border cn-border cn-text rounded-lg hover:opacity-90 cursor-pointer"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              {settings?.secondaryDir ? '變更' : '選擇資料夾'}
            </button>
            {settings?.secondaryDir && (
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await api.backup.setSettings({ secondaryDir: '' });
                    return '已取消異地備份（已複製過去的檔案不會刪除）';
                  })
                }
                className="p-1.5 cn-text-muted hover:text-red-600 rounded cursor-pointer"
                title="取消異地備份"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {status?.lastMirrorError && (
            <div className="text-xs text-amber-700 dark:text-amber-300">{status.lastMirrorError}</div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap pt-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleBackupNow()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white cn-accent-bg rounded-lg disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            立即備份
          </button>
          <button
            type="button"
            onClick={() => void api.openFolder('backup')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium cn-surface border cn-border cn-text rounded-lg hover:opacity-90 cursor-pointer"
          >
            <HardDriveDownload className="w-3.5 h-3.5" />
            開啟備份資料夾
          </button>
        </div>
      </section>

      {/* Backup list */}
      <section className="p-4 rounded-xl border cn-border cn-surface-alt space-y-2">
        <h3 className="text-sm font-semibold cn-text flex items-center gap-1.5">
          <History className="w-4 h-4 cn-accent-text" />
          備份紀錄與還原（共 {list.length} 份）
        </h3>
        <p className="text-xs cn-text-muted">
          還原會把「整個工作區」換回該時間點的內容。還原前會先自動備份目前的資料，所以還原錯了也能再還原回來。只想取回部分案件時，請改用匯出／匯入。
        </p>
        {list.length === 0 ? (
          <p className="text-xs cn-text-muted">目前還沒有備份。</p>
        ) : (
          <div className="border cn-border rounded-lg cn-surface overflow-hidden">
            <table className="w-full text-xs">
              <thead className="cn-surface-alt cn-text-muted">
                <tr>
                  <th className="text-left font-medium px-2.5 py-1.5">時間</th>
                  <th className="text-left font-medium px-2.5 py-1.5">類型</th>
                  <th className="text-right font-medium px-2.5 py-1.5">案件</th>
                  <th className="text-right font-medium px-2.5 py-1.5">大小</th>
                  <th className="px-2.5 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.name} className="border-t cn-border cn-text">
                    <td className="px-2.5 py-1.5 font-mono tabular-nums whitespace-nowrap">{fmtTime(e.createdAt)}</td>
                    <td className="px-2.5 py-1.5">{KIND_LABEL[e.kind]}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono tabular-nums">{e.caseCount ?? '?'}</td>
                    <td className="px-2.5 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{fmtSize(e.sizeBytes)}</td>
                    <td className="px-2.5 py-1.5 text-right">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmRestore(e)}
                        className="inline-flex items-center gap-1 cn-accent-text hover:underline disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3 h-3" />
                        還原
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.length > 12 && (
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="text-xs cn-accent-text hover:underline cursor-pointer"
          >
            {showAll ? '只顯示最近 12 份' : `顯示全部 ${list.length} 份`}
          </button>
        )}
      </section>

      {confirmRestore && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-950/50">
          <div className="w-full max-w-md cn-surface border cn-border rounded-xl shadow-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold cn-text">確定要還原這份備份嗎？</h3>
            <p className="text-xs cn-text-secondary leading-relaxed">
              將把目前所有資料換成 <b>{fmtTime(confirmRestore.createdAt)}</b>（{KIND_LABEL[confirmRestore.kind]}備份，
              {confirmRestore.caseCount ?? '?'} 筆案件）的內容。
              <br />
              在這之後做的修改不會出現在還原後的資料中，但還原前會先自動建立一份「還原前」備份，需要時可以再還原回來。
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmRestore(null)}
                className="px-4 py-2 text-xs font-medium cn-text-secondary hover:opacity-80 rounded-lg cursor-pointer"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleRestore(confirmRestore)}
                className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
              >
                確認還原
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
