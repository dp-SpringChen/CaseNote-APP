import fs from 'node:fs';
import path from 'node:path';
import type {
  BackupEntry,
  BackupKind,
  BackupSettings,
  BackupStatus,
} from '../src/desktop/desktopApi';
import { inspectDatabaseFile, type CaseNoteDb } from './db';

const FILE_RE =
  /^casenote_(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})(\d{3})?_(auto|daily|exit|manual|pre-upgrade|pre-import|pre-restore)\.db$/;

const ROLLING_KINDS: BackupKind[] = ['auto', 'daily', 'exit'];

/** Retention policy for rolling (automatic) backups. */
export const RETENTION = {
  /** Always keep this many of the newest automatic backups. */
  recent: 48,
  /** Plus the newest backup of each of the last N days. */
  days: 30,
  /** Plus the newest backup of each of the last N months. */
  months: 12,
  /** Safety copies taken before upgrade / import / restore: keep newest N of each. */
  safety: 10,
} as const;

export const BACKUP_INTERVAL_CHOICES = [10, 30, 60, 120] as const;
const DEFAULT_INTERVAL_MIN = 30;

function pad(n: number, w = 2): string {
  return String(n).padStart(w, '0');
}

function backupName(kind: BackupKind, at: Date): string {
  return `casenote_${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(
    at.getHours()
  )}${pad(at.getMinutes())}${pad(at.getSeconds())}${pad(at.getMilliseconds(), 3)}_${kind}.db`;
}

function parseName(name: string): { kind: BackupKind; createdAt: number } | null {
  const m = FILE_RE.exec(name);
  if (!m) return null;
  const at = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
    Number(m[6]),
    Number(m[7] ?? 0)
  );
  return { kind: m[8] as BackupKind, createdAt: at.getTime() };
}

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function monthKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}`;
}

/** Copies via a temp name + rename so a half-written file never has a valid name. */
function atomicCopy(src: string, dest: string): void {
  const tmp = `${dest}.tmp`;
  fs.copyFileSync(src, tmp);
  const fd = fs.openSync(tmp, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmp, dest);
}

export class BackupManager {
  private timer: NodeJS.Timeout | null = null;
  private lastAutoAt = Date.now();
  private status: BackupStatus = {
    lastBackupAt: null,
    lastBackupName: null,
    lastError: null,
    lastMirrorError: null,
    pendingChanges: false,
  };

  constructor(
    private readonly getDb: () => CaseNoteDb,
    public readonly dir: string
  ) {
    fs.mkdirSync(dir, { recursive: true });
    this.cleanupTempFiles(dir);
    const newest = this.list()[0];
    if (newest) {
      this.status.lastBackupAt = newest.createdAt;
      this.status.lastBackupName = newest.name;
    }
  }

  /* ------------------------------ settings ------------------------------ */

  getSettings(): BackupSettings {
    const db = this.getDb();
    const raw = Number(db.getMeta('backup_interval_min'));
    const intervalMin = (BACKUP_INTERVAL_CHOICES as readonly number[]).includes(raw)
      ? raw
      : DEFAULT_INTERVAL_MIN;
    return { intervalMin, secondaryDir: db.getMeta('backup_secondary_dir') ?? '' };
  }

  setSettings(next: Partial<BackupSettings>): BackupSettings {
    const db = this.getDb();
    if (next.intervalMin !== undefined) {
      if (!(BACKUP_INTERVAL_CHOICES as readonly number[]).includes(next.intervalMin)) {
        throw new Error('不支援的備份間隔');
      }
      db.setMeta('backup_interval_min', String(next.intervalMin));
    }
    if (next.secondaryDir !== undefined) {
      const dir = next.secondaryDir.trim();
      if (dir && !path.isAbsolute(dir)) throw new Error('異地備份位置必須是完整路徑');
      db.setMeta('backup_secondary_dir', dir);
      this.status.lastMirrorError = null;
    }
    return this.getSettings();
  }

  getStatus(): BackupStatus {
    const db = this.getDb();
    const lastSeq = Number(db.getMeta('last_backup_seq') ?? '-1');
    return { ...this.status, pendingChanges: db.changeSeq() !== lastSeq };
  }

  /* ------------------------------ create ------------------------------- */

  /**
   * Creates a verified backup. Automatic kinds are skipped when nothing has
   * changed since the previous backup. Returns null when skipped.
   */
  create(kind: BackupKind, opts: { force?: boolean } = {}): BackupEntry | null {
    const db = this.getDb();
    const seq = db.changeSeq();
    const lastSeq = Number(db.getMeta('last_backup_seq') ?? '-1');
    if (!opts.force && ROLLING_KINDS.includes(kind) && seq === lastSeq) return null;
    if (db.isEmpty() && kind !== 'manual') return null;

    const now = new Date();
    const name = backupName(kind, now);
    const finalPath = path.join(this.dir, name);
    const tmpPath = `${finalPath}.tmp`;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      db.vacuumInto(tmpPath);
      const info = inspectDatabaseFile(tmpPath);
      fs.renameSync(tmpPath, finalPath);

      db.setMeta('last_backup_seq', String(seq));
      db.setMeta('last_backup_at', String(now.getTime()));
      this.status.lastBackupAt = now.getTime();
      this.status.lastBackupName = name;
      this.status.lastError = null;

      this.mirror(finalPath, name);
      this.prune(this.dir);

      return {
        name,
        kind,
        createdAt: now.getTime(),
        sizeBytes: fs.statSync(finalPath).size,
        caseCount: info.caseCount,
        notebookCount: info.notebookCount,
      };
    } catch (err) {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // ignore
      }
      this.status.lastError = `${now.toLocaleString('zh-TW', { hour12: false })} 備份失敗：${
        err instanceof Error ? err.message : String(err)
      }`;
      throw err;
    }
  }

  private mirror(file: string, name: string): void {
    const secondary = this.getSettings().secondaryDir;
    if (!secondary) return;
    try {
      fs.mkdirSync(secondary, { recursive: true });
      atomicCopy(file, path.join(secondary, name));
      this.prune(secondary);
      this.status.lastMirrorError = null;
    } catch (err) {
      this.status.lastMirrorError = `無法複製到異地備份位置（${secondary}）：${
        err instanceof Error ? err.message : String(err)
      }`;
    }
  }

  /* ------------------------------- list -------------------------------- */

  list(): BackupEntry[] {
    let names: string[] = [];
    try {
      names = fs.readdirSync(this.dir);
    } catch {
      return [];
    }
    const entries: BackupEntry[] = [];
    for (const name of names) {
      const parsed = parseName(name);
      if (!parsed) continue;
      try {
        const st = fs.statSync(path.join(this.dir, name));
        entries.push({
          name,
          kind: parsed.kind,
          createdAt: parsed.createdAt,
          sizeBytes: st.size,
          caseCount: null,
          notebookCount: null,
        });
      } catch {
        // file vanished
      }
    }
    entries.sort((a, b) => b.createdAt - a.createdAt);
    return entries;
  }

  /** Same as list(), with record counts read from each file (slower). */
  listDetailed(): BackupEntry[] {
    return this.list().map((e) => {
      try {
        const info = inspectDatabaseFile(path.join(this.dir, e.name));
        return { ...e, caseCount: info.caseCount, notebookCount: info.notebookCount };
      } catch {
        return e;
      }
    });
  }

  resolve(name: string): string {
    if (!parseName(name) || path.basename(name) !== name) throw new Error('無效的備份檔名');
    const file = path.join(this.dir, name);
    if (!fs.existsSync(file)) throw new Error('找不到備份檔');
    return file;
  }

  latestVerified(): string | null {
    for (const e of this.list()) {
      const file = path.join(this.dir, e.name);
      try {
        inspectDatabaseFile(file);
        return file;
      } catch {
        // try the next older one
      }
    }
    return null;
  }

  /* ------------------------------- prune ------------------------------- */

  prune(dir: string): void {
    let names: string[];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return;
    }
    const all = names
      .map((name) => ({ name, parsed: parseName(name) }))
      .filter((x): x is { name: string; parsed: NonNullable<ReturnType<typeof parseName>> } =>
        x.parsed !== null
      )
      .sort((a, b) => b.parsed.createdAt - a.parsed.createdAt);

    const keep = new Set<string>();
    const now = Date.now();

    const rolling = all.filter((x) => ROLLING_KINDS.includes(x.parsed.kind));
    rolling.slice(0, RETENTION.recent).forEach((x) => keep.add(x.name));
    const seenDays = new Set<string>();
    const seenMonths = new Set<string>();
    for (const x of rolling) {
      const age = now - x.parsed.createdAt;
      const dk = dayKey(x.parsed.createdAt);
      if (age <= RETENTION.days * 86_400_000 && !seenDays.has(dk)) {
        seenDays.add(dk);
        keep.add(x.name);
      }
      const mk = monthKey(x.parsed.createdAt);
      if (age <= RETENTION.months * 31 * 86_400_000 && !seenMonths.has(mk)) {
        seenMonths.add(mk);
        keep.add(x.name);
      }
    }

    for (const kind of ['pre-upgrade', 'pre-import', 'pre-restore'] as BackupKind[]) {
      all
        .filter((x) => x.parsed.kind === kind)
        .slice(0, RETENTION.safety)
        .forEach((x) => keep.add(x.name));
    }
    // Manual backups are never removed automatically.
    all.filter((x) => x.parsed.kind === 'manual').forEach((x) => keep.add(x.name));

    for (const x of all) {
      if (keep.has(x.name)) continue;
      try {
        fs.unlinkSync(path.join(dir, x.name));
      } catch {
        // locked or already gone: try again next time
      }
    }
  }

  private cleanupTempFiles(dir: string): void {
    try {
      for (const name of fs.readdirSync(dir)) {
        if (name.endsWith('.db.tmp')) fs.unlinkSync(path.join(dir, name));
      }
    } catch {
      // ignore
    }
  }

  /* ----------------------------- scheduling ---------------------------- */

  /** Takes the once-a-day backup if today's has not been taken yet. */
  ensureDailyBackup(): void {
    const today = dayKey(Date.now());
    const hasToday = this.list().some(
      (e) => ROLLING_KINDS.includes(e.kind) && dayKey(e.createdAt) === today
    );
    if (!hasToday) {
      try {
        this.create('daily', { force: true });
      } catch {
        // status.lastError is set; the UI shows it
      }
    }
  }

  start(): void {
    this.stop();
    this.lastAutoAt = Date.now();
    this.timer = setInterval(() => {
      const { intervalMin } = this.getSettings();
      if (Date.now() - this.lastAutoAt < intervalMin * 60_000) return;
      this.lastAutoAt = Date.now();
      try {
        this.create('auto');
      } catch {
        // status.lastError is set; the UI shows it
      }
    }, 30_000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
