import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  cleanLibraryTmp,
  detectSyncedPath,
  ensureLibraryDirs,
  getLibraryLayout,
  isPathInside,
  itemRelPath,
  localSourceKey,
  resolveLibraryRelPath,
  urlSourceKey,
  type LibraryLayout
} from '../src/main/library/layout'
import {
  SCHEMA_VERSION,
  migrate,
  migrationBackupPath,
  openLibraryDatabase,
  withTransaction
} from '../src/main/library/db'
import { LibraryRepository, type StoredFolder, type StoredItem } from '../src/main/library/repository'
import { LibraryImporter, type ImageFetchResult } from '../src/main/library/importer'

const PNG_SIG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const GIF_SIG = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 5, 6, 7])

let tmpRoot = ''
const openDbs: DatabaseSync[] = []

function createLayout(): LibraryLayout {
  const layout = getLibraryLayout(path.join(tmpRoot, 'library'))
  ensureLibraryDirs(layout)
  return layout
}

function openRepo(layout: LibraryLayout): { db: DatabaseSync; repo: LibraryRepository } {
  const { db } = openLibraryDatabase(layout.dbPath)
  openDbs.push(db)
  return { db, repo: new LibraryRepository(db) }
}

function writeFixture(layout: LibraryLayout, name: string, content: string | Uint8Array): string {
  const dir = path.join(layout.root, '..', 'fixtures')
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  writeFileSync(file, content)
  return file
}

function makeImporter(
  layout: LibraryLayout,
  repo: LibraryRepository,
  options: {
    mode?: 'reference' | 'copy'
    fetch?: (url: string) => Promise<ImageFetchResult>
    ids?: string[]
  } = {}
): { importer: LibraryImporter; fetchMock: ReturnType<typeof vi.fn> } {
  let counter = 0
  const fetchMock = vi.fn(
    options.fetch ??
      (async (): Promise<ImageFetchResult> => ({ ok: false, reason: 'no network in tests' }))
  )
  const importer = new LibraryImporter({
    layout,
    repo,
    getStorageMode: () => options.mode ?? 'reference',
    fetchImage: fetchMock,
    newId: () => {
      const id =
        options.ids?.[counter] ?? `00000000-0000-4000-8000-${String(counter + 1).padStart(12, '0')}`
      counter += 1
      return id
    }
  })
  return { importer, fetchMock }
}

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'mistdock-store-'))
})

afterEach(() => {
  for (const db of openDbs.splice(0)) {
    try {
      db.close()
    } catch {
      // already closed
    }
  }
  rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('library layout', () => {
  it('creates the expected folders and cleans stale temp files', () => {
    const layout = getLibraryLayout(path.join(tmpRoot, 'library'))
    ensureLibraryDirs(layout)
    expect(existsSync(layout.dbPath)).toBe(false)
    expect(existsSync(layout.filesDir)).toBe(true)
    expect(existsSync(layout.thumbsDir)).toBe(true)
    expect(existsSync(layout.tmpDir)).toBe(true)
    writeFileSync(path.join(layout.tmpDir, 'a.part'), 'x')
    writeFileSync(path.join(layout.tmpDir, 'b.part'), 'y')
    expect(cleanLibraryTmp(layout)).toBe(2)
    expect(cleanLibraryTmp(layout)).toBe(0)
  })

  it('resolves stored relative paths only inside the library', () => {
    const layout = getLibraryLayout(path.join(tmpRoot, 'library'))
    expect(itemRelPath('id1', 'a.png')).toBe('files/id1/a.png')
    expect(resolveLibraryRelPath(layout, 'files/id1/a.png')).toBe(path.join(layout.root, 'files', 'id1', 'a.png'))
    expect(resolveLibraryRelPath(layout, '../outside.png')).toBeNull()
    expect(resolveLibraryRelPath(layout, 'files/../secrets.txt')).toBeNull()
    expect(resolveLibraryRelPath(layout, 'files\\id1\\a.png')).toBeNull()
    expect(resolveLibraryRelPath(layout, 'C:/Windows/win.ini')).toBeNull()
    expect(resolveLibraryRelPath(layout, '')).toBeNull()
    expect(isPathInside(layout.root, layout.root)).toBe(false)
    expect(isPathInside(layout.root, path.join(layout.root, 'files'))).toBe(true)
  })

  it('builds case-insensitive local source keys', () => {
    const file = path.join(tmpRoot, 'Photo.PNG')
    expect(localSourceKey(file)).toBe(localSourceKey(file.toLowerCase()))
    expect(localSourceKey(file).startsWith('local:')).toBe(true)
    expect(urlSourceKey('HTTPS://Example.com/A.png#frag')).toBe('web:https://example.com/A.png')
  })

  it('flags OneDrive, Dropbox and UNC database locations', () => {
    const db = 'C:\\Users\\me\\OneDrive\\MistDock\\library\\library.db'
    expect(detectSyncedPath(db, { OneDrive: 'C:\\Users\\me\\OneDrive' })).toBe('OneDrive 同步目录')
    expect(
      detectSyncedPath('C:\\Users\\me\\Dropbox\\lib\\library.db', { USERPROFILE: 'C:\\Users\\me' })
    ).toBe('Dropbox 同步目录')
    expect(detectSyncedPath('\\\\server\\share\\library.db', {})).toBe('收藏库位于网络路径')
    expect(
      detectSyncedPath('C:\\Users\\me\\MistDock\\library\\library.db', { OneDrive: 'C:\\Users\\me\\OneDrive' })
    ).toBeNull()
  })
})

describe('database and migrations', () => {
  it('opens in WAL mode, migrates once and survives reopens', () => {
    const layout = createLayout()
    const first = openLibraryDatabase(layout.dbPath)
    expect(first.journal.journalMode).toBe('wal')
    expect(first.journal.synchronous).toBe(1)
    expect(first.journal.warning).toBeNull()
    const version = first.db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(version.user_version).toBe(SCHEMA_VERSION)
    const repo = new LibraryRepository(first.db)
    expect(repo.count()).toBe(0)
    first.db.close()

    const second = openLibraryDatabase(layout.dbPath)
    openDbs.push(second.db)
    expect(second.journal.journalMode).toBe('wal')
    expect(migrate(second.db)).toBe(SCHEMA_VERSION)
    expect(new LibraryRepository(second.db).count()).toBe(0)
  })

  it('falls back to DELETE journal mode for synced folders', () => {
    const layout = createLayout()
    const opened = openLibraryDatabase(layout.dbPath, { OneDrive: tmpRoot })
    openDbs.push(opened.db)
    expect(opened.journal.journalMode).toBe('delete')
    expect(opened.journal.synchronous).toBe(2)
    expect(opened.journal.warning).toContain('OneDrive')
  })

  it('refuses to open a database created by a newer app version', () => {
    const layout = createLayout()
    const raw = new DatabaseSync(layout.dbPath)
    raw.exec('PRAGMA user_version = 99')
    raw.close()
    expect(() => openLibraryDatabase(layout.dbPath)).toThrow(/99/)
  })

  it('rolls back failed transactions', () => {
    const layout = createLayout()
    const { db, repo } = openRepo(layout)
    const item = sampleItem('a', 'local:a', 1)
    expect(() =>
      withTransaction(db, () => {
        repo.insert(item)
        throw new Error('boom')
      })
    ).toThrow('boom')
    expect(repo.count()).toBe(0)
  })

  it('creates the folders table and rebuilds items with folder_id on a fresh database', () => {
    const layout = createLayout()
    const { db, repo } = openRepo(layout)
    expect(SCHEMA_VERSION).toBe(2)
    const foldersSql = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'folders'")
      .get() as { sql: string }
    expect(foldersSql.sql).toContain('parent_id')
    const itemsSql = db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'items'")
      .get() as { sql: string }
    expect(itemsSql.sql).toContain('folder_id')
    expect(itemsSql.sql).not.toMatch(/source_key\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i)
    const indexes = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'items'").all() as Array<{
        name: string
      }>
    ).map((row) => row.name)
    expect(indexes).toEqual(
      expect.arrayContaining(['idx_items_created_at', 'idx_items_folder_created', 'idx_items_source_key'])
    )
    expect(repo.listFolders()).toEqual([])
  })

  it('upgrades a v1 library in place after writing a backup copy', () => {
    const layout = getLibraryLayout(path.join(tmpRoot, 'legacy'))
    mkdirSync(layout.root, { recursive: true })
    // Build a database that looks exactly like a Phase 2 (schema v1) library.
    const raw = new DatabaseSync(layout.dbPath)
    raw.exec(`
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
      INSERT INTO items (id, name, ext, mime, source, storage, source_key, original_path, size, created_at, updated_at)
      VALUES ('old-1', '旧收藏.png', 'png', 'image/png', 'local', 'reference', 'local:c:\\old.png', 'C:\\old.png', 42, 10, 10);
      PRAGMA user_version = 1;
    `)
    raw.close()

    const opened = openLibraryDatabase(layout.dbPath)
    openDbs.push(opened.db)
    expect(opened.backupPath).toBe(migrationBackupPath(layout.dbPath, 1))
    expect(opened.backupPath?.endsWith('library.db.bak-v1')).toBe(true)
    expect(existsSync(opened.backupPath as string)).toBe(true)
    // The backup stays on schema v1 and keeps the original row.
    const backup = new DatabaseSync(opened.backupPath as string)
    const backupRow = backup.prepare('SELECT user_version FROM pragma_user_version').get() as {
      user_version: number
    }
    expect(backupRow.user_version).toBe(1)
    expect((backup.prepare('SELECT COUNT(*) AS c FROM items').get() as { c: number }).c).toBe(1)
    backup.close()

    const repo = new LibraryRepository(opened.db)
    const version = opened.db.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(version.user_version).toBe(2)
    const migrated = repo.list()
    expect(migrated).toHaveLength(1)
    expect(migrated[0]).toMatchObject({
      id: 'old-1',
      name: '旧收藏.png',
      ext: 'png',
      storage: 'reference',
      originalPath: 'C:\\old.png',
      size: 42,
      folderId: null,
      createdAt: 10
    })
    // Folders work after the upgrade and source keys are no longer UNIQUE.
    repo.insertFolder(sampleFolder('f1', '旧库新文件夹', null, 20))
    expect(repo.listFolders().map((folder) => folder.name)).toEqual(['旧库新文件夹'])
    repo.insert({ ...sampleItem('old-2', 'local:c:\\old.png', 11), folderId: 'f1' })
    expect(repo.count()).toBe(2)
    opened.db.close()

    // Reopening an already migrated library does not migrate or back up again.
    const reopened = openLibraryDatabase(layout.dbPath)
    openDbs.push(reopened.db)
    expect(reopened.backupPath).toBeNull()
    expect(new LibraryRepository(reopened.db).count()).toBe(2)
  })

  it('rolls back a failed schema upgrade and leaves user_version untouched', () => {
    const layout = getLibraryLayout(path.join(tmpRoot, 'broken'))
    mkdirSync(layout.root, { recursive: true })
    const raw = new DatabaseSync(layout.dbPath)
    raw.exec(`
      CREATE TABLE items (id TEXT PRIMARY KEY, name TEXT NOT NULL);
      PRAGMA user_version = 1;
    `)
    raw.close()
    expect(() => openLibraryDatabase(layout.dbPath)).toThrow()
    const check = new DatabaseSync(layout.dbPath)
    const row = check.prepare('PRAGMA user_version').get() as { user_version: number }
    expect(row.user_version).toBe(1)
    const table = check.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'folders'").get()
    expect(table).toBeUndefined()
    check.close()
  })
})

function sampleFolder(id: string, name: string, parentId: string | null, createdAt: number): StoredFolder {
  return { id, name, parentId, createdAt, updatedAt: createdAt }
}

function sampleItem(id: string, sourceKey: string, createdAt: number): StoredItem {
  return {
    id,
    name: `${id}.png`,
    ext: 'png',
    mime: 'image/png',
    source: 'local',
    storage: 'reference',
    sourceKey,
    originalPath: `C:\\pics\\${id}.png`,
    relPath: null,
    sourceUrl: null,
    size: 100,
    thumbState: 'pending',
    thumbRelPath: null,
    thumbVersion: 0,
    folderId: null,
    createdAt,
    updatedAt: createdAt
  }
}

describe('LibraryRepository', () => {
  it('inserts, lists newest first, finds by source key and updates thumbnails', () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    repo.insertFolder(sampleFolder('folder-1', 'Folder', null, 1))
    repo.insert(sampleItem('a', 'local:a', 100))
    repo.insert(sampleItem('b', 'local:b', 300))
    repo.insert(sampleItem('c', 'local:c', 200))
    expect(repo.list().map((item) => item.id)).toEqual(['b', 'c', 'a'])
    expect(repo.get('a')?.name).toBe('a.png')
    expect(repo.get('missing')).toBeNull()
    expect(repo.findBySourceKey('local:c')?.id).toBe('c')
    expect(repo.findBySourceKey('local:zzz')).toBeNull()

    expect(repo.setThumb('a', 'ready', 'thumbs/a.png', 555)).toBe(true)
    const updated = repo.get('a')
    expect(updated?.thumbState).toBe('ready')
    expect(updated?.thumbRelPath).toBe('thumbs/a.png')
    expect(updated?.thumbVersion).toBe(555)
    expect(updated?.updatedAt).toBe(555)
    expect(repo.setThumb('nope', 'failed', null, 1)).toBe(false)

    // source_key is no longer UNIQUE: copies may share a source. Dedupe lookup
    // still resolves to the oldest row.
    const copy = sampleItem('dup', 'local:a', 400)
    repo.insert(copy)
    expect(repo.findBySourceKey('local:a')?.id).toBe('a')
    expect(repo.count()).toBe(4)

    expect(repo.renameItem('a', '改名.png', 'png', 'image/png', 600)).toBe(true)
    expect(repo.get('a')).toMatchObject({ name: '改名.png', ext: 'png', updatedAt: 600 })
    expect(repo.renameItem('nope', 'x.png', 'png', 'image/png', 600)).toBe(false)

    expect(repo.setItemRelPath('dup', 'files/dup/new.png', 610)).toBe(true)
    expect(repo.get('dup')?.relPath).toBe('files/dup/new.png')
    expect(repo.setItemRelPath('nope', 'x', 610)).toBe(false)

    expect(repo.moveItems(['a', 'c'], 'folder-1', 620)).toBe(2)
    expect(repo.get('a')?.folderId).toBe('folder-1')
    expect(repo.get('c')?.updatedAt).toBe(620)
    expect(repo.get('b')?.folderId).toBeNull()
    expect(repo.moveItems([], null, 620)).toBe(0)
    expect(() => repo.moveItems(['b'], 'ghost-folder', 620)).toThrow(/FOREIGN KEY/i)
    expect(repo.get('b')?.folderId).toBeNull()

    expect(repo.removeMany(['b', 'zzz'])).toBe(1)
    expect(repo.remove('c')).toBe(true)
    expect(repo.remove('c')).toBe(false)
    expect(repo.list().map((item) => item.id)).toEqual(['dup', 'a'])
  })

  it('stores folders per parent with case-insensitive unique names', () => {
    const layout = createLayout()
    const { db, repo } = openRepo(layout)
    repo.insertFolder(sampleFolder('parent-a', 'Parent', null, 0))
    repo.insertFolder(sampleFolder('f1', 'Design', null, 1))
    repo.insertFolder(sampleFolder('f2', 'design', 'parent-a', 2))
    repo.insertFolder(sampleFolder('f3', 'Inspiration', 'parent-a', 3))
    repo.insertFolder(sampleFolder('f4', '设计', null, 4))
    expect(repo.listFolders().map((folder) => folder.id)).toEqual(['f1', 'f2', 'f3', 'parent-a', 'f4'])
    expect(repo.getFolder('f1')).toMatchObject({ id: 'f1', name: 'Design', parentId: null, createdAt: 1 })
    expect(repo.getFolder('zzz')).toBeNull()

    // Same name under the same parent is rejected regardless of case…
    expect(() => repo.insertFolder(sampleFolder('f5', 'DESIGN', null, 5))).toThrow(/UNIQUE/i)
    // …but allowed under a different parent.
    expect(repo.findChildFolder(null, 'design')?.id).toBe('f1')
    expect(repo.findChildFolder('parent-a', 'INSPIRATION')?.id).toBe('f3')
    expect(repo.findChildFolder('parent-a', 'missing')).toBeNull()
    expect(repo.findChildFolder(null, '设计')?.id).toBe('f4')

    expect(repo.renameFolder('f1', 'Brand', 10)).toBe(true)
    expect(repo.getFolder('f1')).toMatchObject({ name: 'Brand', updatedAt: 10 })
    expect(repo.renameFolder('nope', 'x', 10)).toBe(false)
    // A rename colliding with a sibling is rejected by the database, while a
    // rename under another parent may reuse the name.
    expect(() => db.prepare('UPDATE folders SET name = ? WHERE id = ?').run('设计', 'f1')).toThrow(/UNIQUE/i)
    expect(repo.renameFolder('f2', 'brand', 11)).toBe(true)

    // Foreign keys are enforced: items cannot point at a missing folder.
    expect(() => repo.insert({ ...sampleItem('x', 'local:x', 1), folderId: 'ghost' })).toThrow(/FOREIGN KEY/i)
  })

  it('removes a folder together with nested folders and their items', () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    repo.insertFolder(sampleFolder('root-a', 'A', null, 1))
    repo.insertFolder(sampleFolder('child', 'B', 'root-a', 2))
    repo.insertFolder(sampleFolder('grandchild', 'C', 'child', 3))
    repo.insertFolder(sampleFolder('other', 'Other', null, 4))
    repo.insert({ ...sampleItem('i-root', 'local:1', 10) })
    repo.insert({ ...sampleItem('i-a', 'local:2', 11), folderId: 'root-a' })
    repo.insert({ ...sampleItem('i-b', 'local:3', 12), folderId: 'child' })
    repo.insert({ ...sampleItem('i-c', 'local:4', 13), folderId: 'grandchild' })
    repo.insert({ ...sampleItem('i-other', 'local:5', 14), folderId: 'other' })

    const removed = repo.removeFolderTree('root-a')
    expect(removed.folderIds.sort()).toEqual(['child', 'grandchild', 'root-a'])
    expect(removed.itemIds.sort()).toEqual(['i-a', 'i-b', 'i-c'])
    expect(repo.listFolders().map((folder) => folder.id)).toEqual(['other'])
    expect(repo.list().map((item) => item.id).sort()).toEqual(['i-other', 'i-root'])

    // Removing a leaf only touches that leaf; removing a missing id is a no-op.
    const leaf = repo.removeFolderTree('other')
    expect(leaf).toEqual({ folderIds: ['other'], itemIds: ['i-other'] })
    expect(repo.removeFolderTree('other')).toEqual({ folderIds: [], itemIds: [] })
    expect(repo.count()).toBe(1)
  })
})

describe('LibraryImporter', () => {
  it('adds local files in reference mode without copying', async () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    const { importer } = makeImporter(layout, repo, { mode: 'reference' })
    const file = writeFixture(layout, '灵感 示例.png', PNG_SIG)

    const outcome = await importer.addEntries([{ kind: 'path', path: file }])
    expect(outcome.failed).toEqual([])
    expect(outcome.duplicates).toEqual([])
    expect(outcome.added).toHaveLength(1)
    const item = outcome.added[0]
    expect(item.name).toBe('灵感 示例.png')
    expect(item.storage).toBe('reference')
    expect(item.originalPath).toBe(path.resolve(file))
    expect(item.relPath).toBeNull()
    expect(item.mime).toBe('image/png')
    expect(item.ext).toBe('png')
    expect(item.thumbState).toBe('pending')
    expect(existsSync(path.join(layout.filesDir, item.id))).toBe(false)

    // Dragging the same file again is reported as a duplicate.
    const again = await importer.addEntries([{ kind: 'path', path: file }])
    expect(again.added).toEqual([])
    expect(again.duplicates).toEqual([{ name: '灵感 示例.png', itemId: item.id }])
  })

  it('reports missing files, directories and special files as failures', async () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    const { importer } = makeImporter(layout, repo)
    const dir = path.join(layout.root, 'some-folder')
    mkdirSync(dir, { recursive: true })
    const outcome = await importer.addEntries([
      { kind: 'path', path: path.join(tmpRoot, 'missing.png') },
      { kind: 'path', path: dir }
    ])
    expect(outcome.added).toEqual([])
    expect(outcome.failed).toHaveLength(2)
    expect(outcome.failed[0]).toMatchObject({ name: 'missing.png', reason: '文件不存在或已被移动' })
    expect(outcome.failed[1]).toMatchObject({ name: 'some-folder', reason: '暂不支持直接拖入文件夹' })
  })

  it('copies files into the library in copy mode, independent from the original', async () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    const { importer } = makeImporter(layout, repo, { mode: 'copy' })
    const file = writeFixture(layout, '设计 稿.txt', 'original content')
    const outcome = await importer.addEntries([{ kind: 'path', path: file }])
    expect(outcome.failed).toEqual([])
    const item = outcome.added[0]
    expect(item.storage).toBe('copy')
    expect(item.originalPath).toBe(path.resolve(file))
    expect(item.relPath).toBe(`files/${item.id}/设计 稿.txt`)
    const copied = resolveLibraryRelPath(layout, item.relPath as string) as string
    expect(readFileSync(copied, 'utf8')).toBe('original content')

    writeFileSync(file, 'changed later')
    expect(readFileSync(copied, 'utf8')).toBe('original content')

    const again = await importer.addEntries([{ kind: 'path', path: file }])
    expect(again.duplicates).toEqual([{ name: '设计 稿.txt', itemId: item.id }])
  })

  it('adds browser image bytes, sanitizes names and deduplicates by content', async () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    const { importer } = makeImporter(layout, repo)
    const outcome = await importer.addEntries([
      { kind: 'bytes', name: 'photo', mime: 'image/png', bytes: PNG_SIG, sourceUrl: 'https://example.com/p' }
    ])
    expect(outcome.failed).toEqual([])
    const item = outcome.added[0]
    expect(item.source).toBe('web')
    expect(item.storage).toBe('fetched')
    expect(item.name).toBe('photo.png')
    expect(item.ext).toBe('png')
    expect(item.mime).toBe('image/png')
    expect(item.sourceUrl).toBe('https://example.com/p')
    expect(item.sourceKey).toBe(`bytes:${item.sourceKey.slice('bytes:'.length)}`)
    const stored = resolveLibraryRelPath(layout, item.relPath as string) as string
    expect(Array.from(readFileSync(stored).subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])

    const again = await importer.addEntries([
      { kind: 'bytes', name: 'renamed-copy.png', mime: 'image/png', bytes: PNG_SIG }
    ])
    expect(again.added).toEqual([])
    expect(again.duplicates).toEqual([{ name: 'renamed-copy.png', itemId: item.id }])

    const rejected = await importer.addEntries([
      { kind: 'bytes', name: 'not-image.bin', mime: '', bytes: new Uint8Array([1, 2, 3, 4]) },
      { kind: 'bytes', name: 'empty.png', mime: 'image/png', bytes: new Uint8Array() }
    ])
    expect(rejected.added).toEqual([])
    expect(rejected.failed.map((failure) => failure.reason)).toEqual([
      '不是受支持的图片格式',
      '图片内容为空'
    ])
  })

  it('downloads web images with URL fallbacks and caches failures per candidate', async () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    const fetch = vi.fn(async (url: string): Promise<ImageFetchResult> => {
      if (url === 'https://example.com/page') {
        return { ok: false, reason: '链接内容不是图片' }
      }
      if (url === 'https://cdn.example.com/test/My%20Shot.gif?w=1') {
        return { ok: true, contentType: 'image/gif', bytes: GIF_SIG, finalUrl: 'https://cdn.example.com/final.gif' }
      }
      return { ok: false, reason: '服务器返回 404' }
    })
    const { importer } = makeImporter(layout, repo, { fetch })
    const outcome = await importer.addEntries([
      {
        kind: 'url',
        urls: ['https://example.com/page', 'https://cdn.example.com/test/My%20Shot.gif?w=1#frag']
      }
    ])
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      'https://example.com/page',
      'https://cdn.example.com/test/My%20Shot.gif?w=1'
    ])
    expect(outcome.failed).toEqual([])
    const item = outcome.added[0]
    expect(item.name).toBe('My Shot.gif')
    expect(item.mime).toBe('image/gif')
    expect(item.ext).toBe('gif')
    expect(item.source).toBe('web')
    expect(item.storage).toBe('fetched')
    expect(item.sourceUrl).toBe('https://cdn.example.com/test/My%20Shot.gif?w=1')
    expect(item.size).toBe(GIF_SIG.byteLength)

    // Same URL again: deduplicated before any network request.
    const again = await importer.addEntries([
      { kind: 'url', urls: ['https://cdn.example.com/test/My%20Shot.gif?w=1'] }
    ])
    expect(again.duplicates[0].itemId).toBe(item.id)
    expect(fetch).toHaveBeenCalledTimes(2)

    const failed = await importer.addEntries([{ kind: 'url', urls: ['https://example.com/nope.png'] }])
    expect(failed.added).toEqual([])
    expect(failed.failed).toEqual([{ name: 'nope.png', reason: '服务器返回 404' }])
  })

  it('rejects URL responses that are not images even when the server says 200', async () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    const html = new TextEncoder().encode('<html>not an image</html>')
    const { importer } = makeImporter(layout, repo, {
      fetch: async () => ({ ok: true, contentType: 'text/html', bytes: html, finalUrl: 'https://example.com/x' })
    })
    const outcome = await importer.addEntries([{ kind: 'url', urls: ['https://example.com/x.png'] }])
    expect(outcome.added).toEqual([])
    expect(outcome.failed).toEqual([{ name: 'x.png', reason: '链接内容不是图片' }])
  })

  it('keeps the drop order in the listing by giving earlier entries newer timestamps', async () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    const { importer } = makeImporter(layout, repo)
    const first = writeFixture(layout, 'first.png', PNG_SIG)
    const second = writeFixture(layout, 'second.png', PNG_SIG)
    const outcome = await importer.addEntries([
      { kind: 'path', path: first },
      { kind: 'path', path: second }
    ])
    expect(outcome.added.map((item) => item.name)).toEqual(['first.png', 'second.png'])
    expect(outcome.added[0].createdAt).toBeGreaterThan(outcome.added[1].createdAt)
    expect(repo.list().map((item) => item.name)).toEqual(['first.png', 'second.png'])
  })

  it('reads the storage mode on every import so config changes apply immediately', async () => {
    const layout = createLayout()
    const { repo } = openRepo(layout)
    let mode: 'reference' | 'copy' = 'reference'
    const importer = new LibraryImporter({
      layout,
      repo,
      getStorageMode: () => mode,
      fetchImage: async () => ({ ok: false, reason: 'n/a' })
    })
    const first = writeFixture(layout, 'one.png', PNG_SIG)
    const second = writeFixture(layout, 'two.png', PNG_SIG)
    const a = await importer.addEntries([{ kind: 'path', path: first }])
    mode = 'copy'
    const b = await importer.addEntries([{ kind: 'path', path: second }])
    expect(a.added[0].storage).toBe('reference')
    expect(b.added[0].storage).toBe('copy')
  })
})
