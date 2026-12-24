import type { DatabaseSync, StatementSync } from 'node:sqlite'
import type {
  LibraryItemSource,
  LibraryItemStorage,
  LibraryThumbState
} from '@shared/library'
import { withTransaction } from './db'

/** Row shape as persisted in SQLite. */
export interface StoredItem {
  id: string
  name: string
  ext: string
  mime: string
  source: LibraryItemSource
  storage: LibraryItemStorage
  sourceKey: string
  originalPath: string | null
  relPath: string | null
  sourceUrl: string | null
  size: number
  thumbState: LibraryThumbState
  thumbRelPath: string | null
  thumbVersion: number
  /** Owning folder id, or null for the library root. */
  folderId: string | null
  createdAt: number
  updatedAt: number
}

/** Row shape of a folder. `parentId === null` means the library root. */
export interface StoredFolder {
  id: string
  name: string
  parentId: string | null
  createdAt: number
  updatedAt: number
}

export interface RemovedFolderTree {
  folderIds: string[]
  itemIds: string[]
}

const COLUMNS = `
  id, name, ext, mime, source, storage, source_key, original_path, rel_path, source_url,
  size, thumb_state, thumb_rel_path, thumb_version, folder_id, created_at, updated_at
`

const FOLDER_COLUMNS = 'id, name, parent_id, created_at, updated_at'

interface ItemRow {
  id: string
  name: string
  ext: string
  mime: string
  source: string
  storage: string
  source_key: string
  original_path: string | null
  rel_path: string | null
  source_url: string | null
  size: number | bigint
  thumb_state: string
  thumb_rel_path: string | null
  thumb_version: number | bigint
  folder_id: string | null
  created_at: number | bigint
  updated_at: number | bigint
}

interface FolderRow {
  id: string
  name: string
  parent_id: string | null
  created_at: number | bigint
  updated_at: number | bigint
}

function toStoredItem(row: ItemRow): StoredItem {
  return {
    id: row.id,
    name: row.name,
    ext: row.ext,
    mime: row.mime,
    source: row.source === 'web' ? 'web' : 'local',
    storage: row.storage === 'copy' || row.storage === 'fetched' ? row.storage : 'reference',
    sourceKey: row.source_key,
    originalPath: row.original_path,
    relPath: row.rel_path,
    sourceUrl: row.source_url,
    size: Number(row.size),
    thumbState:
      row.thumb_state === 'ready' || row.thumb_state === 'failed' || row.thumb_state === 'none'
        ? row.thumb_state
        : 'pending',
    thumbRelPath: row.thumb_rel_path,
    thumbVersion: Number(row.thumb_version),
    folderId: row.folder_id ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  }
}

function toStoredFolder(row: FolderRow): StoredFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id ?? null,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at)
  }
}

export class LibraryRepository {
  private readonly db: DatabaseSync

  private readonly listStmt: StatementSync
  private readonly getStmt: StatementSync
  private readonly findByKeyStmt: StatementSync
  private readonly insertStmt: StatementSync
  private readonly setThumbStmt: StatementSync
  private readonly countStmt: StatementSync
  private readonly deleteStmt: StatementSync
  private readonly renameStmt: StatementSync
  private readonly setRelPathStmt: StatementSync
  private readonly setFolderStmt: StatementSync

  private readonly listFoldersStmt: StatementSync
  private readonly getFolderStmt: StatementSync
  private readonly findChildFolderStmt: StatementSync
  private readonly insertFolderStmt: StatementSync
  private readonly renameFolderStmt: StatementSync
  private readonly moveFolderStmt: StatementSync
  private readonly deleteFolderStmt: StatementSync
  private readonly subtreeFoldersStmt: StatementSync
  private readonly subtreeItemIdsStmt: StatementSync

  constructor(db: DatabaseSync) {
    this.db = db
    this.listStmt = db.prepare(
      `SELECT ${COLUMNS} FROM items ORDER BY created_at DESC, id DESC`
    )
    this.getStmt = db.prepare(`SELECT ${COLUMNS} FROM items WHERE id = ?`)
    // source_key is no longer UNIQUE (copies may share a source), so pick the
    // oldest entry deterministically as "the" original for dedupe reporting.
    this.findByKeyStmt = db.prepare(
      `SELECT ${COLUMNS} FROM items WHERE source_key = ? ORDER BY created_at ASC, id ASC LIMIT 1`
    )
    this.insertStmt = db.prepare(`
      INSERT INTO items (
        id, name, ext, mime, source, storage, source_key, original_path, rel_path, source_url,
        size, thumb_state, thumb_rel_path, thumb_version, folder_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    this.setThumbStmt = db.prepare(`
      UPDATE items
         SET thumb_state = ?, thumb_rel_path = ?, thumb_version = ?, updated_at = ?
       WHERE id = ?
    `)
    this.countStmt = db.prepare('SELECT COUNT(*) AS count FROM items')
    this.deleteStmt = db.prepare('DELETE FROM items WHERE id = ?')
    this.renameStmt = db.prepare(
      'UPDATE items SET name = ?, ext = ?, mime = ?, updated_at = ? WHERE id = ?'
    )
    this.setRelPathStmt = db.prepare(
      'UPDATE items SET rel_path = ?, updated_at = ? WHERE id = ?'
    )
    this.setFolderStmt = db.prepare(
      'UPDATE items SET folder_id = ?, updated_at = ? WHERE id = ?'
    )

    this.listFoldersStmt = db.prepare(
      `SELECT ${FOLDER_COLUMNS} FROM folders ORDER BY name COLLATE NOCASE ASC, id ASC`
    )
    this.getFolderStmt = db.prepare(`SELECT ${FOLDER_COLUMNS} FROM folders WHERE id = ?`)
    this.findChildFolderStmt = db.prepare(
      `SELECT ${FOLDER_COLUMNS} FROM folders
        WHERE COALESCE(parent_id, '') = ? AND name = ? COLLATE NOCASE
        LIMIT 1`
    )
    this.insertFolderStmt = db.prepare(`
      INSERT INTO folders (id, name, parent_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?)
    `)
    this.renameFolderStmt = db.prepare(
      'UPDATE folders SET name = ?, updated_at = ? WHERE id = ?'
    )
    this.moveFolderStmt = db.prepare(
      'UPDATE folders SET parent_id = ?, name = ?, updated_at = ? WHERE id = ?'
    )
    this.deleteFolderStmt = db.prepare('DELETE FROM folders WHERE id = ?')
    const subtree = `
      WITH RECURSIVE sub(id, depth) AS (
        SELECT id, 0 FROM folders WHERE id = ?
        UNION ALL
        SELECT f.id, sub.depth + 1 FROM folders f JOIN sub ON f.parent_id = sub.id
      )
    `
    this.subtreeFoldersStmt = db.prepare(`${subtree} SELECT id FROM sub ORDER BY depth DESC`)
    this.subtreeItemIdsStmt = db.prepare(
      `${subtree} SELECT i.id AS id FROM items i WHERE i.folder_id IN (SELECT id FROM sub)`
    )
  }

  // -------------------------------------------------------------------------
  // Items
  // -------------------------------------------------------------------------

  list(): StoredItem[] {
    return (this.listStmt.all() as unknown as ItemRow[]).map(toStoredItem)
  }

  get(id: string): StoredItem | null {
    const row = this.getStmt.get(id) as unknown as ItemRow | undefined
    return row ? toStoredItem(row) : null
  }

  findBySourceKey(sourceKey: string): StoredItem | null {
    const row = this.findByKeyStmt.get(sourceKey) as unknown as ItemRow | undefined
    return row ? toStoredItem(row) : null
  }

  insert(item: StoredItem): StoredItem {
    this.insertStmt.run(
      item.id,
      item.name,
      item.ext,
      item.mime,
      item.source,
      item.storage,
      item.sourceKey,
      item.originalPath,
      item.relPath,
      item.sourceUrl,
      item.size,
      item.thumbState,
      item.thumbRelPath,
      item.thumbVersion,
      item.folderId,
      item.createdAt,
      item.updatedAt
    )
    return item
  }

  setThumb(
    id: string,
    state: LibraryThumbState,
    thumbRelPath: string | null,
    version: number
  ): boolean {
    const result = this.setThumbStmt.run(state, thumbRelPath, version, version, id)
    return Number(result.changes) > 0
  }

  /** Updates the display name (and derived extension / MIME type). */
  renameItem(id: string, name: string, ext: string, mime: string, updatedAt: number): boolean {
    const result = this.renameStmt.run(name, ext, mime, updatedAt, id)
    return Number(result.changes) > 0
  }

  setItemRelPath(id: string, relPath: string | null, updatedAt: number): boolean {
    const result = this.setRelPathStmt.run(relPath, updatedAt, id)
    return Number(result.changes) > 0
  }

  /** Moves items into `folderId` (null = root). Returns how many rows changed. */
  moveItems(ids: readonly string[], folderId: string | null, updatedAt: number): number {
    if (ids.length === 0) return 0
    return withTransaction(this.db, () => {
      let changed = 0
      for (const id of ids) {
        const result = this.setFolderStmt.run(folderId, updatedAt, id)
        changed += Number(result.changes)
      }
      return changed
    })
  }

  remove(id: string): boolean {
    const result = this.deleteStmt.run(id)
    return Number(result.changes) > 0
  }

  removeMany(ids: readonly string[]): number {
    if (ids.length === 0) return 0
    return withTransaction(this.db, () => {
      let removed = 0
      for (const id of ids) {
        const result = this.deleteStmt.run(id)
        removed += Number(result.changes)
      }
      return removed
    })
  }

  count(): number {
    const row = this.countStmt.get() as { count?: number | bigint } | undefined
    return Number(row?.count ?? 0)
  }

  // -------------------------------------------------------------------------
  // Folders
  // -------------------------------------------------------------------------

  listFolders(): StoredFolder[] {
    return (this.listFoldersStmt.all() as unknown as FolderRow[]).map(toStoredFolder)
  }

  getFolder(id: string): StoredFolder | null {
    const row = this.getFolderStmt.get(id) as unknown as FolderRow | undefined
    return row ? toStoredFolder(row) : null
  }

  /** Case-insensitive lookup of a direct child folder by name. */
  findChildFolder(parentId: string | null, name: string): StoredFolder | null {
    const row = this.findChildFolderStmt.get(parentId ?? '', name) as unknown as FolderRow | undefined
    return row ? toStoredFolder(row) : null
  }

  insertFolder(folder: StoredFolder): StoredFolder {
    this.insertFolderStmt.run(
      folder.id,
      folder.name,
      folder.parentId,
      folder.createdAt,
      folder.updatedAt
    )
    return folder
  }

  renameFolder(id: string, name: string, updatedAt: number): boolean {
    const result = this.renameFolderStmt.run(name, updatedAt, id)
    return Number(result.changes) > 0
  }

  /** Re-parents a folder (and renames it if the caller resolved a name clash). */
  moveFolder(id: string, parentId: string | null, name: string, updatedAt: number): boolean {
    const result = this.moveFolderStmt.run(parentId, name, updatedAt, id)
    return Number(result.changes) > 0
  }

  /**
   * Deletes a folder, every nested folder below it and all items inside.
   * Returns the ids that were removed so the caller can clean up stored files.
   */
  removeFolderTree(id: string): RemovedFolderTree {
    return withTransaction(this.db, () => {
      const folderIds = (this.subtreeFoldersStmt.all(id) as Array<{ id: string }>).map((row) => row.id)
      if (folderIds.length === 0) return { folderIds: [], itemIds: [] }
      const itemIds = (this.subtreeItemIdsStmt.all(id) as Array<{ id: string }>).map((row) => row.id)
      for (const itemId of itemIds) this.deleteStmt.run(itemId)
      for (const folderId of folderIds) this.deleteFolderStmt.run(folderId)
      return { folderIds, itemIds }
    })
  }
}
