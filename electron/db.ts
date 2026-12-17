import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import {
  STORE_NAMES,
  type BatchOp,
  type RawWorkspace,
  type StoreName,
  type StoredRecord,
} from '../src/desktop/desktopApi';

/**
 * Bump when the on-disk table layout changes, and append a migration below.
 * Never edit an existing migration: databases in the field have already run it.
 */
export const SCHEMA_VERSION = 1;

const TABLES: Record<StoreName, string> = {
  notebooks: 'notebooks',
  cases: 'cases',
  tasks: 'tasks',
  caseLinks: 'case_links',
  caseMedia: 'case_media',
};

/** Field of each record that is copied into the indexed parent_id column. */
const PARENT_FIELD: Record<StoreName, string | null> = {
  notebooks: null,
  cases: 'notebookId',
  tasks: 'caseId',
  caseLinks: 'caseId',
  caseMedia: 'caseId',
};

const MIGRATIONS: Array<(db: DatabaseSync) => void> = [
  // v0 -> v1: initial layout. Records are stored as JSON documents so that
  // adding a field to a record never requires a table migration.
  (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    for (const store of STORE_NAMES) {
      const t = TABLES[store];
      db.exec(`
        CREATE TABLE IF NOT EXISTS ${t} (
          id TEXT PRIMARY KEY,
          parent_id TEXT,
          updated_at INTEGER,
          data TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_${t}_parent ON ${t}(parent_id);
      `);
    }
  },
];

export class DataTooNewError extends Error {
  constructor(public readonly fileVersion: number) {
    super(`資料庫結構版本 v${fileVersion} 比本程式支援的 v${SCHEMA_VERSION} 新`);
  }
}

export class DataCorruptError extends Error {}

function sqlQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function applyPragmas(db: DatabaseSync): void {
  // Rollback journal (not WAL): keeps the database a single file, works on
  // USB sticks and network shares, and is still fully atomic per transaction.
  db.exec('PRAGMA journal_mode = DELETE;');
  // FULL: every commit is flushed to disk before returning, so a power cut
  // can lose at most the transaction in flight, never corrupt older data.
  db.exec('PRAGMA synchronous = FULL;');
  db.exec('PRAGMA busy_timeout = 5000;');
}

export function quickCheck(db: DatabaseSync): string {
  const rows = db.prepare('PRAGMA quick_check').all() as Array<Record<string, unknown>>;
  const msgs = rows.map((r) => String(Object.values(r)[0]));
  return msgs.length === 1 && msgs[0] === 'ok' ? 'ok' : msgs.join('; ');
}

/** Opens a file read-only, checks it and counts records. Throws if unusable. */
export function inspectDatabaseFile(file: string): {
  schemaVersion: number;
  caseCount: number;
  notebookCount: number;
} {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const check = quickCheck(db);
    if (check !== 'ok') throw new DataCorruptError(`完整性檢查失敗：${check}`);
    const schemaVersion = Number(
      (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    );
    const count = (t: string) => {
      try {
        return Number((db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n);
      } catch {
        return 0;
      }
    };
    return {
      schemaVersion,
      caseCount: count(TABLES.cases),
      notebookCount: count(TABLES.notebooks),
    };
  } finally {
    db.close();
  }
}

export interface OpenResult {
  /** File did not exist before (brand-new workspace). */
  created: boolean;
  /** user_version found on disk before any migration. */
  fileVersion: number;
}

export class CaseNoteDb {
  private db: DatabaseSync | null = null;

  constructor(public readonly file: string) {}

  /**
   * Opens the database and validates it, but does not migrate.
   * Call migrate() afterwards (after taking a pre-upgrade backup if needed).
   */
  open(): OpenResult {
    const created = !fs.existsSync(this.file);
    let db: DatabaseSync;
    try {
      db = new DatabaseSync(this.file);
    } catch (err) {
      throw new DataCorruptError(err instanceof Error ? err.message : String(err));
    }
    try {
      applyPragmas(db);
      if (!created) {
        const check = quickCheck(db);
        if (check !== 'ok') throw new DataCorruptError(`完整性檢查失敗：${check}`);
      }
      const fileVersion = Number(
        (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
      );
      if (fileVersion > SCHEMA_VERSION) throw new DataTooNewError(fileVersion);
      this.db = db;
      return { created, fileVersion };
    } catch (err) {
      db.close();
      if (err instanceof DataTooNewError || err instanceof DataCorruptError) throw err;
      throw new DataCorruptError(err instanceof Error ? err.message : String(err));
    }
  }

  needsMigration(): boolean {
    return this.userVersion() < SCHEMA_VERSION;
  }

  /** Runs all pending migrations inside one transaction (all or nothing). */
  migrate(): void {
    const db = this.handle();
    const from = this.userVersion();
    if (from >= SCHEMA_VERSION) return;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (let v = from; v < SCHEMA_VERSION; v += 1) {
        MIGRATIONS[v](db);
      }
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }

  isOpen(): boolean {
    return this.db !== null;
  }

  private handle(): DatabaseSync {
    if (!this.db) throw new Error('資料庫尚未開啟');
    return this.db;
  }

  private userVersion(): number {
    return Number(
      (this.handle().prepare('PRAGMA user_version').get() as { user_version: number })
        .user_version
    );
  }

  getMeta(key: string): string | null {
    const row = this.handle().prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      | { value: string }
      | undefined;
    return row ? row.value : null;
  }

  setMeta(key: string, value: string): void {
    this.handle()
      .prepare(
        'INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      )
      .run(key, value);
  }

  /** Monotonic counter bumped by every data write; used to skip no-op backups. */
  changeSeq(): number {
    return Number(this.getMeta('change_seq') ?? '0');
  }

  isEmpty(): boolean {
    const db = this.handle();
    for (const store of STORE_NAMES) {
      const row = db.prepare(`SELECT 1 AS x FROM ${TABLES[store]} LIMIT 1`).get();
      if (row) return false;
    }
    return true;
  }

  loadAll(): RawWorkspace {
    const db = this.handle();
    const out = {} as RawWorkspace;
    for (const store of STORE_NAMES) {
      const rows = db.prepare(`SELECT data FROM ${TABLES[store]}`).all() as Array<{
        data: string;
      }>;
      out[store] = [];
      for (const r of rows) {
        try {
          out[store].push(JSON.parse(r.data) as StoredRecord);
        } catch {
          // A single unreadable row must not hide the rest of the workspace.
        }
      }
    }
    return out;
  }

  get(store: StoreName, id: string): StoredRecord | null {
    assertStore(store);
    const row = this.handle()
      .prepare(`SELECT data FROM ${TABLES[store]} WHERE id = ?`)
      .get(id) as { data: string } | undefined;
    return row ? (JSON.parse(row.data) as StoredRecord) : null;
  }

  /** Applies every op in one transaction: either all are saved or none are. */
  batch(ops: BatchOp[]): void {
    if (!Array.isArray(ops)) throw new Error('無效的寫入要求');
    for (const op of ops) validateOp(op);
    if (ops.length === 0) return;

    const db = this.handle();
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const op of ops) {
        const table = TABLES[op.store];
        if (op.type === 'delete') {
          db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(op.id);
        } else {
          const parentField = PARENT_FIELD[op.store];
          const parent = parentField ? op.record[parentField] : null;
          const updated = op.record.updatedAt;
          db.prepare(
            `INSERT INTO ${table}(id, parent_id, updated_at, data) VALUES (?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET parent_id = excluded.parent_id,
               updated_at = excluded.updated_at, data = excluded.data`
          ).run(
            op.record.id,
            typeof parent === 'string' ? parent : null,
            typeof updated === 'number' ? updated : null,
            JSON.stringify(op.record)
          );
        }
      }
      this.setMeta('change_seq', String(this.changeSeq() + 1));
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  /** Writes a consistent, compacted copy of the database to `dest` (must not exist). */
  vacuumInto(dest: string): void {
    this.handle().exec(`VACUUM INTO ${sqlQuote(dest)}`);
  }
}

function assertStore(store: unknown): asserts store is StoreName {
  if (typeof store !== 'string' || !(STORE_NAMES as readonly string[]).includes(store)) {
    throw new Error(`未知的資料表：${String(store)}`);
  }
}

function validateOp(op: BatchOp): void {
  if (!op || typeof op !== 'object') throw new Error('無效的寫入要求');
  assertStore(op.store);
  if (op.type === 'delete') {
    if (typeof op.id !== 'string' || !op.id) throw new Error('刪除要求缺少 id');
    return;
  }
  if (op.type === 'put') {
    const rec = op.record;
    if (!rec || typeof rec !== 'object' || typeof rec.id !== 'string' || !rec.id) {
      throw new Error('寫入資料缺少 id');
    }
    return;
  }
  throw new Error('未知的寫入類型');
}
