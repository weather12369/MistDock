import { copyFileSync, existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { detectSyncedPath } from './layout'

export const SCHEMA_VERSION = 2

export interface JournalInfo {
  journalMode: string
  synchronous: number
  /** Non-null when the database had to fall back from WAL (sync folder / network share). */
  warning: string | null
}

interface Migration {
  version: number
  up: (db: DatabaseSync) => void
}

const MIGRATIONS: Migration[] = [
  {
    version: 1,
    up: (db) => {
      db.exec(`
        CREATE TABLE items (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          ext TEXT NOT NULL DEFAULT '',
          mime TEXT NOT NULL DEFAULT 'application/octet-stream',
          source TEXT NOT NULL CHECK (source IN ('local', 'web')),
          storage TEXT NOT NULL CHECK (storage IN ('reference', 'copy', 'fetched')),
          source_key TEXT NOT NULL UNIQUE,
          original_path TEXT,
          rel_path TEXT,
          source_url TEXT,
          size INTEGER NOT NULL DEFAULT 0,
          thumb_state TEXT NOT NULL DEFAULT 'pending'
            CHECK (thumb_state IN ('pending', 'ready', 'failed', 'none')),
          thumb_rel_path TEXT,
          thumb_version INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE INDEX idx_items_created_at ON items (created_at DESC, id DESC);
      `)
    }
  },
  {
    version: 2,
    up: (db) => {
      // Phase 3: folders (nested via parent_id) and items.folder_id. The
      // UNIQUE constraint on source_key is dropped in favour of a plain index
      // so "复制到…" can create another entry backed by the same source; SQLite
      // cannot drop a table constraint in place, so `items` is rebuilt.
      db.exec(`
        CREATE TABLE folders (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX idx_folders_parent_name
          ON folders (COALESCE(parent_id, ''), name COLLATE NOCASE);
        CREATE INDEX idx_folders_parent ON folders (parent_id);

        CREATE TABLE items_v2 (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          ext TEXT NOT NULL DEFAULT '',
          mime TEXT NOT NULL DEFAULT 'application/octet-stream',
          source TEXT NOT NULL CHECK (source IN ('local', 'web')),
          storage TEXT NOT NULL CHECK (storage IN ('reference', 'copy', 'fetched')),
          source_key TEXT NOT NULL,
          original_path TEXT,
          rel_path TEXT,
          source_url TEXT,
          size INTEGER NOT NULL DEFAULT 0,
          thumb_state TEXT NOT NULL DEFAULT 'pending'
            CHECK (thumb_state IN ('pending', 'ready', 'failed', 'none')),
          thumb_rel_path TEXT,
          thumb_version INTEGER NOT NULL DEFAULT 0,
          folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        );
        INSERT INTO items_v2 (
          id, name, ext, mime, source, storage, source_key, original_path, rel_path, source_url,
          size, thumb_state, thumb_rel_path, thumb_version, folder_id, created_at, updated_at
        )
        SELECT
          id, name, ext, mime, source, storage, source_key, original_path, rel_path, source_url,
          size, thumb_state, thumb_rel_path, thumb_version, NULL, created_at, updated_at
        FROM items;
        DROP TABLE items;
        ALTER TABLE items_v2 RENAME TO items;
        CREATE INDEX idx_items_created_at ON items (created_at DESC, id DESC);
        CREATE INDEX idx_items_folder_created ON items (folder_id, created_at DESC, id DESC);
        CREATE INDEX idx_items_source_key ON items (source_key);
      `)
    }
  }
]

function readJournalMode(db: DatabaseSync, mode: 'WAL' | 'DELETE'): string {
  // PRAGMA journal_mode cannot be parameterised; `mode` is a closed union.
  const row = db.prepare(`PRAGMA journal_mode = ${mode}`).get() as { journal_mode?: string } | undefined
  return (row?.journal_mode ?? '').toLowerCase()
}

export function configureJournal(
  db: DatabaseSync,
  dbPath: string,
  env: NodeJS.ProcessEnv = process.env
): JournalInfo {
  const risk = detectSyncedPath(dbPath, env)
  if (risk) {
    const actual = readJournalMode(db, 'DELETE')
    db.exec('PRAGMA synchronous = FULL')
    return {
      journalMode: actual || 'delete',
      synchronous: 2,
      warning: `${risk}：已降级为 DELETE 日志模式以确保数据安全`
    }
  }
  const actual = readJournalMode(db, 'WAL')
  if (actual === 'wal') {
    db.exec('PRAGMA synchronous = NORMAL; PRAGMA wal_autocheckpoint = 1000; PRAGMA journal_size_limit = 67108864')
    return { journalMode: 'wal', synchronous: 1, warning: null }
  }
  const fallback = readJournalMode(db, 'DELETE')
  db.exec('PRAGMA synchronous = FULL')
  return {
    journalMode: fallback || 'delete',
    synchronous: 2,
    warning: `无法启用 WAL（实际为 ${actual || 'unknown'}），已回退为 DELETE 日志模式`
  }
}

/** Path of the safety copy written before a v1 library is upgraded in place. */
export function migrationBackupPath(dbPath: string, fromVersion: number): string {
  return `${dbPath}.bak-v${fromVersion}`
}

function readUserVersion(db: DatabaseSync): number {
  const row = db.prepare('PRAGMA user_version').get() as { user_version?: number | bigint } | undefined
  const value = Number(row?.user_version ?? 0)
  return Number.isInteger(value) && value > 0 ? value : 0
}

export function migrate(db: DatabaseSync, targetVersion: number = SCHEMA_VERSION): number {
  let current = readUserVersion(db)
  if (current > targetVersion) {
    throw new Error(`收藏库版本（${current}）高于当前应用支持的版本（${targetVersion}）`)
  }
  for (const migration of MIGRATIONS) {
    if (migration.version <= current || migration.version > targetVersion) continue
    db.exec('BEGIN IMMEDIATE')
    try {
      migration.up(db)
      // user_version cannot be bound as a parameter; version is an integer literal from code.
      db.exec(`PRAGMA user_version = ${migration.version}`)
      db.exec('COMMIT')
      current = migration.version
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK')
      throw error
    }
  }
  return current
}

export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  if (db.isTransaction) return fn()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}

export interface OpenedDatabase {
  db: DatabaseSync
  journal: JournalInfo
  /** Safety copy created before upgrading an existing library, if one was made. */
  backupPath: string | null
}

/**
 * Copies an existing (non-empty) library aside before its schema is upgraded.
 * The WAL is checkpointed first so the copy contains every committed row.
 */
function backupBeforeMigration(db: DatabaseSync, dbPath: string, fromVersion: number): string | null {
  if (!existsSync(dbPath)) return null
  const backupPath = migrationBackupPath(dbPath, fromVersion)
  if (existsSync(backupPath)) return backupPath
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
  } catch {
    // DELETE journal mode / nothing to checkpoint.
  }
  try {
    copyFileSync(dbPath, backupPath)
  } catch (error) {
    const message = String((error as Error | null)?.message ?? error)
    throw new Error(`升级前备份收藏库失败（${backupPath}）：${message}`)
  }
  return backupPath
}

export function openLibraryDatabase(
  dbPath: string,
  env: NodeJS.ProcessEnv = process.env
): OpenedDatabase {
  const db = new DatabaseSync(dbPath, { timeout: 5000 })
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;')
    const journal = configureJournal(db, dbPath, env)
    const current = readUserVersion(db)
    const backupPath =
      current > 0 && current < SCHEMA_VERSION ? backupBeforeMigration(db, dbPath, current) : null
    migrate(db)
    return { db, journal, backupPath }
  } catch (error) {
    try {
      db.close()
    } catch {
      // Already closed / never opened.
    }
    throw error
  }
}
