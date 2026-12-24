import {
  app,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  shell,
  type IpcMainInvokeEvent
} from 'electron'
import { randomUUID } from 'node:crypto'
import { existsSync, promises as fs } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { IPC_CHANNELS } from '@shared/constants'
import {
  DEFAULT_FOLDER_NAME,
  DROP_GRACE_MS,
  MAX_BATCH_IDS,
  MAX_DRAG_OUT_ITEMS,
  MAX_FOLDER_NAME_LENGTH,
  MAX_LIBRARY_NAME_LENGTH,
  buildThumbUrl,
  classifyKind,
  extensionFromName,
  mimeForExt,
  nextAvailableName,
  parseDropEntries,
  sanitizeFileName,
  sanitizeFolderName,
  sanitizeItemName,
  sourceHostOf,
  type AddDroppedResult,
  type CopyItemsResult,
  type DeleteFolderResult,
  type DeleteItemsResult,
  type DragOutResult,
  type FolderMutationResult,
  type ItemMutationResult,
  type LibraryFolder,
  type LibraryItem,
  type LibraryItemUpdatedPayload,
  type LibraryListPayload,
  type MigrateLibraryResult,
  type MoveItemsResult,
  type PathResult,
  type SimpleResult
} from '@shared/library'
import type { DiscStatePayload } from '@shared/disc'
import type { LibraryStatus } from '@shared/types'
import type { ConfigStore } from '../config'
import { log } from '../logger'
import type { WindowManager } from '../window'
import { openLibraryDatabase, withTransaction } from './db'
import {
  cleanLibraryTmp,
  ensureLibraryDirs,
  getLibraryLayout,
  isPathInside,
  itemRelPath,
  resolveLibraryRelPath,
  thumbRelPath,
  type LibraryLayout
} from './layout'
import { LibraryImporter } from './importer'
import { registerLibraryProtocol } from './protocol'
import { LibraryRepository, type StoredFolder, type StoredItem } from './repository'
import { ThumbnailService } from './thumbnails'
import { fetchImageWithNet } from './webImage'

export interface LibraryServiceDeps {
  configStore: ConfigStore
  windowManager: WindowManager
  /** Directory that contains icon.png for the fallback drag image. */
  resourcesDir: string
  /** Notified after the library status changes outside the config (e.g. migration finished). */
  onStatusChanged?: () => void
}

const INVALID_TARGET = Symbol('invalid-target')
const THUMB_EXTENSIONS = ['jpg', 'png'] as const

function describeError(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code
  const message = String((error as Error | null)?.message ?? error ?? '未知错误')
  return code && !message.includes(code) ? `${message}（${code}）` : message
}

/** Ids are only ever used in file-system paths when they match this pattern. */
function isSafeIdSegment(id: string): boolean {
  return /^[A-Za-z0-9_-]{1,128}$/.test(id)
}

function parseIds(raw: unknown, max: number = MAX_BATCH_IDS): string[] {
  if (!Array.isArray(raw)) return []
  const ids: string[] = []
  for (const value of raw) {
    if (typeof value !== 'string' || !value) continue
    if (!ids.includes(value)) ids.push(value)
    if (ids.length >= max) break
  }
  return ids
}

async function countFilesRecursive(dir: string): Promise<number> {
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return 0
  }
  let total = 0
  for (const name of names) {
    const abs = path.join(dir, name)
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      stat = await fs.stat(abs)
    } catch {
      continue
    }
    total += stat.isDirectory() ? await countFilesRecursive(abs) : 1
  }
  return total
}

export class LibraryService {
  private readonly configStore: ConfigStore
  private readonly windowManager: WindowManager
  private readonly resourcesDir: string
  private readonly onStatusChanged?: () => void

  private layout: LibraryLayout | null = null
  private db: DatabaseSync | null = null
  private repo: LibraryRepository | null = null
  private importer: LibraryImporter | null = null
  private thumbnails: ThumbnailService | null = null
  private initError: string | null = null
  private dragOutBusy = false
  private migrating = false
  private activeImports = 0
  private lastCopyTimestamp = 0

  constructor(deps: LibraryServiceDeps) {
    this.configStore = deps.configStore
    this.windowManager = deps.windowManager
    this.resourcesDir = deps.resourcesDir
    this.onStatusChanged = deps.onStatusChanged
  }

  init(): void {
    this.registerIpc()
    const root = this.configStore.get().storage.libraryPath
    try {
      this.openLibrary(root)
      this.initError = null
    } catch (error) {
      this.initError = `收藏库不可用：${describeError(error)}`
      log.error('library', `failed to open library at ${getLibraryLayout(root).root}`, error)
    }
    registerLibraryProtocol({
      layout: () => this.layout,
      getItem: (id) => this.repo?.get(id) ?? null,
      allowedOrigins: () => this.allowedOrigins()
    })
    log.debug('library', `protocol origins allowed: ${this.allowedOrigins().join(', ')}`)
  }

  /** Opens (and if needed migrates) the library at `root`. Throws on failure. */
  private openLibrary(root: string): void {
    const layout = getLibraryLayout(root)
    ensureLibraryDirs(layout)
    const removed = cleanLibraryTmp(layout)
    const { db, journal, backupPath } = openLibraryDatabase(layout.dbPath)
    try {
      const repo = new LibraryRepository(db)
      const importer = new LibraryImporter({
        layout,
        repo,
        getStorageMode: () =>
          this.configStore.get().storage.mode === 'copy' ? 'copy' : 'reference',
        fetchImage: fetchImageWithNet
      })
      const thumbnails = new ThumbnailService({
        layout,
        repo,
        nativeImage: {
          createThumbnailFromPath: (filePath, size) =>
            nativeImage.createThumbnailFromPath(filePath, size),
          createFromPath: (filePath) => nativeImage.createFromPath(filePath),
          createFromBuffer: (buffer) => nativeImage.createFromBuffer(buffer)
        },
        getFileIcon: (filePath, options) => app.getFileIcon(filePath, options),
        log: (message, error) => log.warn('library', message, error),
        onUpdated: (id) => this.broadcastItem(id)
      })
      this.layout = layout
      this.db = db
      this.repo = repo
      this.importer = importer
      this.thumbnails = thumbnails
      log.info(
        'library',
        `opened at ${layout.root} (journal=${journal.journalMode}, items=${repo.count()}, folders=${repo.listFolders().length}${removed ? `, cleaned tmp=${removed}` : ''})`
      )
      if (journal.warning) log.warn('library', journal.warning)
      if (backupPath) log.info('library', `upgraded from an older schema; backup kept at ${backupPath}`)
    } catch (error) {
      try {
        db.close()
      } catch {
        // Already closed.
      }
      throw error
    }
  }

  private closeStorage(): void {
    try {
      this.thumbnails?.close()
    } catch {
      // best effort
    }
    try {
      this.db?.close()
    } catch {
      // best effort
    }
    this.thumbnails = null
    this.importer = null
    this.repo = null
    this.db = null
    this.layout = null
  }

  /** Stops background work and closes the database (app quit / tests). */
  close(): void {
    this.closeStorage()
  }

  /** Snapshot for the settings panel. */
  getStatus(): LibraryStatus {
    const pathValue = this.layout?.root ?? this.configStore.get().storage.libraryPath
    if (this.migrating) return { path: pathValue, available: false, error: '正在迁移收藏库' }
    if (!this.repo || !this.layout) {
      return { path: pathValue, available: false, error: this.initError ?? '收藏库尚未就绪' }
    }
    return { path: this.layout.root, available: true, error: null }
  }

  isMigrating(): boolean {
    return this.migrating
  }

  private allowedOrigins(): string[] {
    const origins = new Set<string>(['file://'])
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (devUrl) {
      try {
        origins.add(new URL(devUrl).origin)
      } catch {
        // Ignore malformed dev URL; file:// still works for production builds.
      }
    }
    return [...origins]
  }

  /** Human-readable reason why library actions cannot run right now, or null. */
  private unavailableError(): string | null {
    if (this.migrating) return '正在迁移收藏库，请稍候'
    if (!this.repo || !this.layout || !this.db) return this.initError ?? '收藏库尚未就绪'
    return null
  }

  // -------------------------------------------------------------------------
  // Mapping to renderer-facing items
  // -------------------------------------------------------------------------

  private resolveItemFile(item: StoredItem): string | null {
    const layout = this.layout
    if (!layout) return null
    if (item.relPath) return resolveLibraryRelPath(layout, item.relPath)
    if (item.originalPath) return item.originalPath
    return null
  }

  private toLibraryItem(item: StoredItem): LibraryItem {
    const abs = this.resolveItemFile(item)
    const missing = !abs || !existsSync(abs)
    const hasThumb = item.thumbState === 'ready' && !!item.thumbRelPath
    return {
      id: item.id,
      name: item.name,
      ext: item.ext,
      kind: classifyKind(item.ext),
      mime: item.mime,
      source: item.source,
      storage: item.storage,
      size: item.size,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      thumbState: item.thumbState,
      thumbVersion: item.thumbVersion,
      thumbUrl: hasThumb ? buildThumbUrl(item.id, item.thumbVersion) : null,
      missing,
      sourceHost: sourceHostOf(item.sourceUrl),
      folderId: item.folderId
    }
  }

  private toLibraryFolder(folder: StoredFolder): LibraryFolder {
    return {
      id: folder.id,
      name: folder.name,
      parentId: folder.parentId,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt
    }
  }

  private listPayload(): LibraryListPayload {
    if (!this.repo || !this.layout) {
      return {
        folders: [],
        items: [],
        error: this.migrating ? '正在迁移收藏库' : this.initError ?? '收藏库尚未就绪'
      }
    }
    try {
      return {
        folders: this.repo.listFolders().map((folder) => this.toLibraryFolder(folder)),
        items: this.repo.list().map((item) => this.toLibraryItem(item)),
        error: null
      }
    } catch (error) {
      log.error('library', 'failed to list items', error)
      return { folders: [], items: [], error: `读取收藏库失败：${describeError(error)}` }
    }
  }

  /**
   * Snapshot for the quick-collect disc: every folder (sorted by the disc
   * module itself) plus a human-readable error when the library cannot serve
   * drops right now.
   */
  getDiscState(): DiscStatePayload {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { folders: [], error: unavailable ?? '收藏库尚未就绪' }
    try {
      return {
        folders: this.repo.listFolders().map((folder) => this.toLibraryFolder(folder)),
        error: null
      }
    } catch (error) {
      log.error('library', 'failed to list folders for disc', error)
      return { folders: [], error: `读取收藏库失败：${describeError(error)}` }
    }
  }

  private broadcastChanged(): void {
    this.windowManager.sendToRenderer(IPC_CHANNELS.libraryChanged, this.listPayload())
  }

  private broadcastItem(id: string): void {
    const item = this.repo?.get(id)
    if (!item || !this.layout) return
    const payload: LibraryItemUpdatedPayload = { item: this.toLibraryItem(item) }
    this.windowManager.sendToRenderer(IPC_CHANNELS.libraryItemUpdated, payload)
  }

  // -------------------------------------------------------------------------
  // Stored-file helpers
  // -------------------------------------------------------------------------

  /** Removes the library-owned copy and thumbnail of an item (never the original). */
  private async removeItemFiles(id: string): Promise<void> {
    const layout = this.layout
    if (!layout || !isSafeIdSegment(id)) return
    const dir = path.join(layout.filesDir, id)
    if (isPathInside(layout.filesDir, dir)) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
    for (const ext of THUMB_EXTENSIONS) {
      await fs.rm(path.join(layout.thumbsDir, `${id}.${ext}`), { force: true }).catch(() => undefined)
    }
  }

  private async copyThumbFor(src: StoredItem, newId: string, now: number): Promise<{ relPath: string | null; version: number }> {
    const layout = this.layout
    if (!layout || src.thumbState !== 'ready' || !src.thumbRelPath) return { relPath: null, version: 0 }
    const srcAbs = resolveLibraryRelPath(layout, src.thumbRelPath)
    if (!srcAbs || !existsSync(srcAbs)) return { relPath: null, version: 0 }
    const ext = src.thumbRelPath.toLowerCase().endsWith('.png') ? 'png' : 'jpg'
    const target = path.join(layout.thumbsDir, `${newId}.${ext}`)
    try {
      await fs.copyFile(srcAbs, target)
      return { relPath: thumbRelPath(newId, ext), version: now }
    } catch {
      return { relPath: null, version: 0 }
    }
  }

  // -------------------------------------------------------------------------
  // Actions — import / drag out
  // -------------------------------------------------------------------------

  /**
   * Adds dropped entries into a folder. Shared by both entry points: files
   * dropped onto the panel and files dropped on the quick-collect disc.
   */
  async addDropped(raw: unknown, rawFolderId?: unknown): Promise<AddDroppedResult> {
    try {
      return await this.handleAddDropped(raw, rawFolderId)
    } catch (error) {
      log.error('library', 'addDropped failed unexpectedly', error)
      return {
        added: [],
        duplicates: [],
        failed: [{ name: '拖入内容', reason: `收藏失败：${describeError(error)}` }]
      }
    }
  }

  private async handleAddDropped(raw: unknown, rawFolderId?: unknown): Promise<AddDroppedResult> {
    const unavailable = this.unavailableError()
    if (unavailable || !this.importer || !this.repo) {
      return {
        added: [],
        duplicates: [],
        failed: [{ name: '收藏库', reason: unavailable ?? '收藏库尚未就绪' }]
      }
    }
    const folderId =
      typeof rawFolderId === 'string' && this.repo.getFolder(rawFolderId) ? rawFolderId : null
    const parsed = parseDropEntries(raw)
    log.info(
      'library',
      `drop received: entries=${parsed.entries.length} kinds=${parsed.entries.map((entry) => entry.kind).join(',') || '-'} rejected=${parsed.rejected.length} folder=${folderId ?? 'root'}`
    )
    this.activeImports += 1
    try {
      const outcome = await this.importer.addEntries(parsed.entries, folderId)
      if (outcome.added.length > 0 || outcome.duplicates.length > 0) {
        // Let the user see the confirmation toast even if the hold hotkey was
        // already released while dragging.
        this.windowManager.deferAutoHide(DROP_GRACE_MS)
      }
      this.broadcastChanged()
      log.info(
        'library',
        `drop done: added=${outcome.added.length} duplicates=${outcome.duplicates.length} failed=${outcome.failed.length}`
      )
      return {
        added: outcome.added.map((item) => this.toLibraryItem(item)),
        duplicates: outcome.duplicates,
        failed: [
          ...parsed.rejected.map((reason) => ({ name: '拖入内容', reason })),
          ...outcome.failed
        ]
      }
    } finally {
      this.activeImports -= 1
    }
  }

  private async dragIcon(firstItemId: string, firstFile: string): Promise<Electron.NativeImage | string> {
    const fallbackPath = path.join(this.resourcesDir, 'icon.png')
    try {
      const item = this.repo?.get(firstItemId)
      if (item?.thumbRelPath && this.layout) {
        const thumbAbs = resolveLibraryRelPath(this.layout, item.thumbRelPath)
        if (thumbAbs && existsSync(thumbAbs)) {
          const image = nativeImage.createFromPath(thumbAbs)
          if (!image.isEmpty()) {
            const resized = image.resize({ width: 96, quality: 'good' })
            if (!resized.isEmpty()) return resized
          }
        }
      }
    } catch {
      // Fall through to the system file icon.
    }
    try {
      const icon = await app.getFileIcon(firstFile, {
        size: 'large'
      })
      if (!icon.isEmpty()) return icon
    } catch {
      // Fall through to the bundled app icon.
    }
    return fallbackPath
  }

  private async handleDragOut(rawIds: unknown): Promise<DragOutResult> {
    if (this.migrating) return { ok: false, error: '正在迁移收藏库，请稍候' }
    if (this.dragOutBusy) return { ok: false, error: '正在拖出上一项，请稍候' }
    const ids = parseIds(rawIds, MAX_DRAG_OUT_ITEMS + 1)
    if (ids.length === 0) return { ok: false, error: '没有可拖出的项目' }
    if (ids.length > MAX_DRAG_OUT_ITEMS) {
      return { ok: false, error: `一次最多拖出 ${MAX_DRAG_OUT_ITEMS} 项` }
    }
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    const win = this.windowManager.getBrowserWindow()
    if (!win || win.webContents.isDestroyed()) return { ok: false, error: '窗口不可用' }

    const files: string[] = []
    for (const id of ids) {
      const item = this.repo.get(id)
      if (!item) return { ok: false, error: '收藏项不存在或已被移除' }
      const abs = this.resolveItemFile(item)
      if (!abs || !existsSync(abs)) {
        return { ok: false, error: `“${item.name}”的原文件已被移动或删除，无法拖出` }
      }
      files.push(abs)
    }

    const icon = await this.dragIcon(ids[0], files[0])
    this.dragOutBusy = true
    this.windowManager.setDragBlocker('dragOut', true)
    const startedAt = Date.now()
    log.info('library', `drag out start items=${files.length} file=${files[0]}`)
    try {
      if (win.isDestroyed() || win.webContents.isDestroyed()) {
        return { ok: false, error: '窗口不可用' }
      }
      // Synchronous on Windows: blocks the main process in the OLE drag loop
      // until the file is dropped or the drag is cancelled. A worker thread
      // keeps the panel in the topmost band meanwhile, so it stays visible
      // above fullscreen drop targets.
      this.windowManager.beginTopmostGuard()
      // Explorer / desktop read Shift and Alt from the global key state and
      // ask for move/link (not offered by Electron's drag source) unless the
      // hold shortcut's modifiers are masked for the duration of the drop.
      this.windowManager.maskHotkeyModifiersForDragOut()
      try {
        win.webContents.startDrag({ file: files[0], files, icon })
      } finally {
        this.windowManager.restoreHotkeyModifiersAfterDragOut()
      }
      log.info('library', `drag out ended after ${Date.now() - startedAt} ms`)
      return { ok: true }
    } catch (error) {
      log.error('library', 'drag out failed', error)
      return { ok: false, error: `发起拖拽失败：${describeError(error)}` }
    } finally {
      this.dragOutBusy = false
      this.windowManager.endTopmostGuard()
      this.windowManager.setDragBlocker('dragOut', false)
      this.windowManager.reassertTopmost()
    }
  }

  // -------------------------------------------------------------------------
  // Actions — folders
  // -------------------------------------------------------------------------

  private handleCreateFolder(rawParentId: unknown, rawName: unknown): FolderMutationResult {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    let parentId: string | null = null
    if (rawParentId !== null && rawParentId !== undefined && rawParentId !== '') {
      if (typeof rawParentId !== 'string' || !this.repo.getFolder(rawParentId)) {
        return { ok: false, error: '父文件夹不存在' }
      }
      parentId = rawParentId
    }
    let base: string
    if (rawName === undefined || rawName === null) {
      base = DEFAULT_FOLDER_NAME
    } else {
      const clean = sanitizeFolderName(rawName)
      if (!clean) return { ok: false, error: '文件夹名称不能为空或包含非法字符' }
      base = clean
    }
    const siblings = new Set(
      this.repo
        .listFolders()
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => folder.name.toLowerCase())
    )
    const name = nextAvailableName(base, siblings, { maxLength: MAX_FOLDER_NAME_LENGTH })
    const now = Date.now()
    const folder: StoredFolder = {
      id: randomUUID(),
      name,
      parentId,
      createdAt: now,
      updatedAt: now
    }
    try {
      this.repo.insertFolder(folder)
    } catch (error) {
      return { ok: false, error: `新建文件夹失败：${describeError(error)}` }
    }
    log.info('library', `folder created id=${folder.id} name=${name} parent=${parentId ?? 'root'}`)
    this.broadcastChanged()
    return { ok: true, folder: this.toLibraryFolder(folder) }
  }

  private handleRenameFolder(rawId: unknown, rawName: unknown): FolderMutationResult {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    const folder = typeof rawId === 'string' ? this.repo.getFolder(rawId) : null
    if (!folder) return { ok: false, error: '文件夹不存在或已被删除' }
    const clean = sanitizeFolderName(rawName)
    if (!clean) return { ok: false, error: '文件夹名称不能为空或包含非法字符' }
    if (clean === folder.name) return { ok: true, folder: this.toLibraryFolder(folder) }
    const siblings = new Set(
      this.repo
        .listFolders()
        .filter((other) => other.parentId === folder.parentId && other.id !== folder.id)
        .map((other) => other.name.toLowerCase())
    )
    const name = nextAvailableName(clean, siblings, { maxLength: MAX_FOLDER_NAME_LENGTH })
    const now = Date.now()
    try {
      this.repo.renameFolder(folder.id, name, now)
    } catch (error) {
      return { ok: false, error: `重命名失败：${describeError(error)}` }
    }
    log.info('library', `folder renamed id=${folder.id} name=${name}`)
    this.broadcastChanged()
    return { ok: true, folder: this.toLibraryFolder({ ...folder, name, updatedAt: now }) }
  }

  private handleMoveFolder(rawId: unknown, rawParentId: unknown): FolderMutationResult {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    const folder = typeof rawId === 'string' ? this.repo.getFolder(rawId) : null
    if (!folder) return { ok: false, error: '文件夹不存在或已被删除' }
    let parentId: string | null = null
    if (rawParentId !== null && rawParentId !== undefined && rawParentId !== '') {
      if (typeof rawParentId !== 'string' || !this.repo.getFolder(rawParentId)) {
        return { ok: false, error: '目标文件夹不存在' }
      }
      parentId = rawParentId
    }
    if (parentId === folder.id) return { ok: false, error: '不能把文件夹移动到它自己里面' }
    if (parentId !== null) {
      // Walk up from the target: reaching the dragged folder means it would
      // become its own descendant (SQLite would happily store that cycle).
      const byId = new Map(this.repo.listFolders().map((entry) => [entry.id, entry]))
      let cursor: string | null = parentId
      const guard = new Set<string>()
      while (cursor !== null && !guard.has(cursor)) {
        guard.add(cursor)
        if (cursor === folder.id) {
          return { ok: false, error: '不能把文件夹移动到它的子文件夹中' }
        }
        cursor = byId.get(cursor)?.parentId ?? null
      }
    }
    if (parentId === folder.parentId) {
      return { ok: true, folder: this.toLibraryFolder(folder) }
    }
    const siblings = new Set(
      this.repo
        .listFolders()
        .filter((other) => other.parentId === parentId && other.id !== folder.id)
        .map((other) => other.name.toLowerCase())
    )
    const name = nextAvailableName(folder.name, siblings, { maxLength: MAX_FOLDER_NAME_LENGTH })
    const now = Date.now()
    try {
      this.repo.moveFolder(folder.id, parentId, name, now)
    } catch (error) {
      return { ok: false, error: `移动文件夹失败：${describeError(error)}` }
    }
    log.info('library', `folder moved id=${folder.id} parent=${parentId ?? 'root'} name=${name}`)
    this.broadcastChanged()
    return { ok: true, folder: this.toLibraryFolder({ ...folder, parentId, name, updatedAt: now }) }
  }

  private async handleDeleteFolder(rawId: unknown): Promise<DeleteFolderResult> {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo || !this.layout) {
      return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    }
    const folder = typeof rawId === 'string' ? this.repo.getFolder(rawId) : null
    if (!folder) return { ok: false, error: '文件夹不存在或已被删除' }
    if (this.activeImports > 0) return { ok: false, error: '正在导入文件，请稍候再删除' }
    const removed = this.repo.removeFolderTree(folder.id)
    // Library-owned copies and thumbnails go away; referenced originals stay.
    for (const itemId of removed.itemIds) await this.removeItemFiles(itemId)
    log.info(
      'library',
      `folder deleted id=${folder.id} folders=${removed.folderIds.length} items=${removed.itemIds.length}`
    )
    this.broadcastChanged()
    return { ok: true, removedFolders: removed.folderIds.length, removedItems: removed.itemIds.length }
  }

  // -------------------------------------------------------------------------
  // Actions — items
  // -------------------------------------------------------------------------

  private async handleRenameItem(rawId: unknown, rawName: unknown): Promise<ItemMutationResult> {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo || !this.db || !this.layout) {
      return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    }
    const item = typeof rawId === 'string' ? this.repo.get(rawId) : null
    if (!item) return { ok: false, error: '收藏项不存在或已被移除' }
    const clean = sanitizeItemName(rawName)
    if (!clean) return { ok: false, error: '名称不能为空或包含非法字符' }
    if (clean === item.name) return { ok: true, item: this.toLibraryItem(item) }

    const taken = new Set(
      this.repo
        .list()
        .filter((other) => other.folderId === item.folderId && other.id !== item.id)
        .map((other) => other.name.toLowerCase())
    )
    const name = nextAvailableName(clean, taken, {
      ext: extensionFromName(clean),
      maxLength: MAX_LIBRARY_NAME_LENGTH
    })
    const newExt = extensionFromName(name)
    const now = Date.now()

    let renamedOnDisk: { from: string; to: string } | null = null
    let newRelPath: string | null = null
    if (item.relPath) {
      const oldAbs = resolveLibraryRelPath(this.layout, item.relPath)
      const relPath = itemRelPath(item.id, sanitizeFileName(name, `file-${item.id.slice(0, 8)}`))
      const newAbs = resolveLibraryRelPath(this.layout, relPath)
      if (!oldAbs || !newAbs) return { ok: false, error: '库内文件路径无效，无法重命名' }
      if (oldAbs !== newAbs && existsSync(oldAbs)) {
        try {
          await fs.rename(oldAbs, newAbs)
          renamedOnDisk = { from: oldAbs, to: newAbs }
        } catch (error) {
          return { ok: false, error: `重命名库内文件失败：${describeError(error)}` }
        }
      }
      newRelPath = relPath
    }

    try {
      withTransaction(this.db, () => {
        this.repo?.renameItem(item.id, name, newExt, mimeForExt(newExt), now)
        if (newRelPath && newRelPath !== item.relPath) {
          this.repo?.setItemRelPath(item.id, newRelPath, now)
        }
      })
    } catch (error) {
      if (renamedOnDisk) {
        await fs.rename(renamedOnDisk.to, renamedOnDisk.from).catch(() => undefined)
      }
      return { ok: false, error: `重命名失败：${describeError(error)}` }
    }

    const updated = this.repo.get(item.id)
    if (!updated) return { ok: false, error: '收藏项不存在或已被移除' }
    log.info('library', `item renamed id=${item.id} name=${name}`)
    this.broadcastChanged()
    return { ok: true, item: this.toLibraryItem(updated) }
  }

  private async handleDeleteItems(rawIds: unknown, rawOptions: unknown): Promise<DeleteItemsResult> {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) {
      return { ok: false, deleted: 0, failed: [], error: unavailable ?? '收藏库尚未就绪' }
    }
    if (this.activeImports > 0) {
      return { ok: false, deleted: 0, failed: [], error: '正在导入文件，请稍候再删除' }
    }
    const ids = parseIds(rawIds)
    if (ids.length === 0) {
      return { ok: false, deleted: 0, failed: [], error: '没有选择要删除的项目' }
    }
    const permanent =
      typeof rawOptions === 'object' && rawOptions !== null && (rawOptions as { permanent?: unknown }).permanent === true

    const failed: DeleteItemsResult['failed'] = []
    let deleted = 0
    for (const id of ids) {
      const item = this.repo.get(id)
      if (!item) continue
      if (permanent && item.storage === 'reference' && item.originalPath && existsSync(item.originalPath)) {
        try {
          await shell.trashItem(item.originalPath)
        } catch (error) {
          failed.push({
            id,
            name: item.name,
            reason: `原文件无法移入回收站：${describeError(error)}`
          })
          continue
        }
      }
      this.repo.remove(id)
      await this.removeItemFiles(id)
      deleted += 1
    }
    if (deleted > 0) {
      log.info('library', `items deleted count=${deleted} permanent=${permanent} failed=${failed.length}`)
      this.broadcastChanged()
    }
    return { ok: failed.length === 0, deleted, failed }
  }

  private handleMoveItems(rawIds: unknown, rawTarget: unknown): MoveItemsResult {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    const target = this.parseTargetFolder(rawTarget)
    if (target === INVALID_TARGET) return { ok: false, error: '目标文件夹不存在' }
    const ids = parseIds(rawIds)
    const movable = ids.filter((id) => {
      const item = this.repo?.get(id)
      return !!item && item.folderId !== target
    })
    if (movable.length === 0) return { ok: true, moved: 0 }
    try {
      const moved = this.repo.moveItems(movable, target, Date.now())
      log.info('library', `items moved count=${moved} target=${target ?? 'root'}`)
      this.broadcastChanged()
      return { ok: true, moved }
    } catch (error) {
      return { ok: false, error: `移动失败：${describeError(error)}` }
    }
  }

  private async handleCopyItems(rawIds: unknown, rawTarget: unknown): Promise<CopyItemsResult> {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo || !this.layout) {
      return { ok: false, items: [], failed: [], error: unavailable ?? '收藏库尚未就绪' }
    }
    const target = this.parseTargetFolder(rawTarget)
    if (target === INVALID_TARGET) return { ok: false, items: [], failed: [], error: '目标文件夹不存在' }
    const ids = parseIds(rawIds)
    if (ids.length === 0) return { ok: false, items: [], failed: [], error: '没有选择要复制的项目' }

    const layout = this.layout
    const failed: CopyItemsResult['failed'] = []
    const added: StoredItem[] = []
    const base = Math.max(Date.now(), this.lastCopyTimestamp + 1) + ids.length - 1
    this.lastCopyTimestamp = base
    const taken = new Set(
      this.repo
        .list()
        .filter((item) => item.folderId === target)
        .map((item) => item.name.toLowerCase())
    )

    this.activeImports += 1
    try {
      for (let index = 0; index < ids.length; index += 1) {
        const src = this.repo.get(ids[index])
        if (!src) {
          failed.push({ name: '收藏项', reason: '收藏项不存在或已被移除' })
          continue
        }
        const createdAt = base - index
        const newId = randomUUID()
        const name = nextAvailableName(src.name, taken, {
          ext: extensionFromName(src.name),
          maxLength: MAX_LIBRARY_NAME_LENGTH
        })
        let relPath: string | null = null
        let copiedDir = false
        try {
          if (src.relPath) {
            // copy / fetched: duplicate the stored file into a fresh item folder.
            const srcAbs = resolveLibraryRelPath(layout, src.relPath)
            if (!srcAbs || !existsSync(srcAbs)) {
              failed.push({ name: src.name, reason: '库内文件缺失，无法复制' })
              continue
            }
            const diskName = sanitizeFileName(name, `file-${newId.slice(0, 8)}`)
            const destDir = path.join(layout.filesDir, newId)
            await fs.mkdir(destDir, { recursive: true })
            copiedDir = true
            await fs.copyFile(srcAbs, path.join(destDir, diskName))
            relPath = itemRelPath(newId, diskName)
          }
          const thumb = await this.copyThumbFor(src, newId, createdAt)
          const copy: StoredItem = {
            ...src,
            id: newId,
            name,
            sourceKey: `${src.sourceKey}#copy:${newId}`,
            // Copies live in the target folder and start with a fresh
            // thumbnail state; everything else mirrors the source row.
            relPath: src.relPath ? relPath : null,
            thumbState: thumb.relPath ? 'ready' : src.thumbState === 'failed' ? 'pending' : src.thumbState,
            thumbRelPath: thumb.relPath,
            thumbVersion: thumb.version,
            folderId: target,
            createdAt,
            updatedAt: createdAt
          }
          try {
            this.repo.insert(copy)
          } catch (error) {
            if (copiedDir) await fs.rm(path.join(layout.filesDir, newId), { recursive: true, force: true }).catch(() => undefined)
            if (thumb.relPath) await fs.rm(path.join(layout.thumbsDir, `${newId}.${thumb.relPath.slice(-3)}`), { force: true }).catch(() => undefined)
            throw error
          }
          taken.add(name.toLowerCase())
          added.push(copy)
          if (copy.thumbState === 'pending') this.thumbnails?.ensure(newId)
        } catch (error) {
          if (copiedDir) await fs.rm(path.join(layout.filesDir, newId), { recursive: true, force: true }).catch(() => undefined)
          failed.push({ name: src.name, reason: `复制失败：${describeError(error)}` })
        }
      }
    } finally {
      this.activeImports -= 1
    }

    if (added.length > 0) {
      log.info('library', `items copied count=${added.length} target=${target ?? 'root'} failed=${failed.length}`)
      this.broadcastChanged()
    }
    return {
      ok: failed.length === 0 && added.length > 0,
      items: added.map((item) => this.toLibraryItem(item)),
      failed
    }
  }

  private handleOpenItem(rawId: unknown): Promise<SimpleResult> {
    return this.openWithDefaultApp(rawId)
  }

  private async openWithDefaultApp(rawId: unknown): Promise<SimpleResult> {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    const item = typeof rawId === 'string' ? this.repo.get(rawId) : null
    if (!item) return { ok: false, error: '收藏项不存在或已被移除' }
    const abs = this.resolveItemFile(item)
    if (!abs || !existsSync(abs)) {
      return { ok: false, error: `“${item.name}”的文件已被移动或删除` }
    }
    try {
      const failure = await shell.openPath(abs)
      if (failure) return { ok: false, error: `无法打开：${failure}` }
      return { ok: true }
    } catch (error) {
      return { ok: false, error: `无法打开：${describeError(error)}` }
    }
  }

  private handleRevealItem(rawId: unknown): SimpleResult {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    const item = typeof rawId === 'string' ? this.repo.get(rawId) : null
    if (!item) return { ok: false, error: '收藏项不存在或已被移除' }
    const abs = this.resolveItemFile(item)
    if (!abs || !existsSync(abs)) {
      return { ok: false, error: `“${item.name}”的文件已被移动或删除` }
    }
    try {
      shell.showItemInFolder(abs)
      return { ok: true }
    } catch (error) {
      return { ok: false, error: `无法在资源管理器中显示：${describeError(error)}` }
    }
  }

  private handleCopyItemPath(rawId: unknown): PathResult {
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    const item = typeof rawId === 'string' ? this.repo.get(rawId) : null
    if (!item) return { ok: false, error: '收藏项不存在或已被移除' }
    const abs = this.resolveItemFile(item)
    if (!abs) return { ok: false, error: '该收藏项没有可用的文件路径' }
    try {
      clipboard.writeText(abs)
      return { ok: true, path: abs }
    } catch (error) {
      return { ok: false, error: `复制路径失败：${describeError(error)}` }
    }
  }

  private parseTargetFolder(raw: unknown): string | null | typeof INVALID_TARGET {
    if (raw === null || raw === undefined || raw === '') return null
    if (typeof raw !== 'string' || !this.repo) return INVALID_TARGET
    return this.repo.getFolder(raw) ? raw : INVALID_TARGET
  }

  // -------------------------------------------------------------------------
  // Actions — library migration
  // -------------------------------------------------------------------------

  /** Best-effort removal of the files a failed migration wrote into an empty target. */
  private async cleanupMigrationTarget(targetRoot: string): Promise<void> {
    for (const name of ['library.db', 'library.db-wal', 'library.db-shm', 'library.db-journal', 'files', 'thumbs', 'tmp']) {
      await fs.rm(path.join(targetRoot, name), { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async handleMigrate(rawTargetDir: unknown): Promise<MigrateLibraryResult> {
    if (this.migrating) return { ok: false, error: '正在迁移收藏库，请稍候' }
    const unavailable = this.unavailableError()
    if (unavailable || !this.repo || !this.layout || !this.db) return { ok: false, error: unavailable ?? '收藏库尚未就绪' }
    if (this.dragOutBusy) return { ok: false, error: '正在拖出文件，请稍候再试' }
    if (this.activeImports > 0) return { ok: false, error: '正在导入文件，请稍候再试' }

    let destination = ''
    if (typeof rawTargetDir === 'string' && rawTargetDir.trim()) {
      destination = rawTargetDir.trim()
    } else {
      const win = this.windowManager.getBrowserWindow()
      const picked = win
        ? await dialog.showOpenDialog(win, {
            title: '选择新的收藏库位置',
            buttonLabel: '迁移到这里',
            properties: ['openDirectory', 'createDirectory']
          })
        : await dialog.showOpenDialog({
            title: '选择新的收藏库位置',
            buttonLabel: '迁移到这里',
            properties: ['openDirectory', 'createDirectory']
          })
      if (picked.canceled || picked.filePaths.length === 0) return { ok: false, canceled: true }
      destination = picked.filePaths[0]
    }

    const oldLayout = this.layout
    const oldRoot = oldLayout.root
    const targetRoot = path.resolve(destination)
    if (targetRoot.toLowerCase() === oldRoot.toLowerCase()) {
      return { ok: false, error: '新位置与当前收藏库相同' }
    }
    if (isPathInside(oldRoot, targetRoot)) {
      return { ok: false, error: '不能迁移到当前收藏库内部的目录' }
    }
    let targetStats: Awaited<ReturnType<typeof fs.stat>> | null = null
    try {
      targetStats = await fs.stat(targetRoot)
    } catch {
      targetStats = null
    }
    if (targetStats && !targetStats.isDirectory()) {
      return { ok: false, error: '目标路径不是文件夹' }
    }
    if (targetStats) {
      const existing = (await fs.readdir(targetRoot)).filter(
        (name) => name !== 'desktop.ini' && name !== 'Thumbs.db'
      )
      if (existing.length > 0) {
        return { ok: false, error: '目标文件夹不是空的，请选择空文件夹或新建一个文件夹' }
      }
    } else {
      try {
        await fs.mkdir(targetRoot, { recursive: true })
      } catch (error) {
        return { ok: false, error: `无法创建目标文件夹：${describeError(error)}` }
      }
    }

    this.migrating = true
    log.info('library', `migration start ${oldRoot} -> ${targetRoot}`)
    const itemsBefore = this.repo.count()
    const foldersBefore = this.repo.listFolders().length
    let closedOld = false
    let switched = false
    try {
      // 1) Flush the WAL into the main database file and release every handle.
      this.thumbnails?.close()
      try {
        this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
      } catch {
        // DELETE journal mode / nothing to checkpoint.
      }
      this.closeStorage()
      closedOld = true

      // 2) Copy the database and the stored files into the empty target.
      const targetLayout = getLibraryLayout(targetRoot)
      await fs.copyFile(oldLayout.dbPath, targetLayout.dbPath)
      await fs.cp(oldLayout.filesDir, targetLayout.filesDir, { recursive: true })
      await fs.cp(oldLayout.thumbsDir, targetLayout.thumbsDir, { recursive: true })
      ensureLibraryDirs(targetLayout)
      const copiedFiles =
        1 + (await countFilesRecursive(targetLayout.filesDir)) + (await countFilesRecursive(targetLayout.thumbsDir))

      // 3) Verify the copy opens and contains the same rows before switching.
      const check = openLibraryDatabase(targetLayout.dbPath)
      try {
        const checkRepo = new LibraryRepository(check.db)
        const itemsAfter = checkRepo.count()
        const foldersAfter = checkRepo.listFolders().length
        if (itemsAfter !== itemsBefore || foldersAfter !== foldersBefore) {
          throw new Error(
            `校验失败：迁移前 ${itemsBefore} 项 / ${foldersBefore} 个文件夹，迁移后 ${itemsAfter} 项 / ${foldersAfter} 个文件夹`
          )
        }
      } finally {
        try {
          check.db.close()
        } catch {
          // Already closed.
        }
      }

      // 4) Point the config at the new library and reopen it there.
      this.configStore.update((draft) => {
        draft.storage.libraryPath = targetRoot
      })
      switched = true
      try {
        this.openLibrary(targetRoot)
        this.initError = null
      } catch (error) {
        // Roll back to the original library, which was never modified.
        log.error('library', 'failed to reopen library after migration; rolling back', error)
        this.configStore.update((draft) => {
          draft.storage.libraryPath = oldRoot
        })
        switched = false
        try {
          this.openLibrary(oldRoot)
          this.initError = null
        } catch (rollbackError) {
          this.initError = `收藏库不可用：${describeError(rollbackError)}`
          log.error('library', 'failed to reopen the original library after rollback', rollbackError)
        }
        await this.cleanupMigrationTarget(targetRoot)
        return { ok: false, error: `迁移失败，已恢复原收藏库：${describeError(error)}` }
      }
      log.info('library', `migration done -> ${targetRoot} files=${copiedFiles} items=${itemsBefore} folders=${foldersBefore}`)
      this.broadcastChanged()
      return { ok: true, libraryPath: targetRoot, copiedFiles }
    } catch (error) {
      log.error('library', 'migration failed', error)
      if (closedOld && !switched) {
        // Nothing was switched yet: reopen the original library and clean up.
        try {
          this.openLibrary(oldRoot)
          this.initError = null
        } catch (reopenError) {
          this.initError = `收藏库不可用：${describeError(reopenError)}`
          log.error('library', 'failed to reopen the original library after failed migration', reopenError)
        }
        await this.cleanupMigrationTarget(targetRoot)
      }
      return { ok: false, error: `迁移失败：${describeError(error)}` }
    } finally {
      this.migrating = false
      try {
        this.onStatusChanged?.()
      } catch {
        // Listener errors must not affect the migration result.
      }
    }
  }

  // -------------------------------------------------------------------------
  // IPC
  // -------------------------------------------------------------------------

  private registerIpc(): void {
    ipcMain.handle(IPC_CHANNELS.libraryList, (event: IpcMainInvokeEvent) => {
      if (!this.windowManager.isTrustedSender(event)) {
        return { folders: [], items: [], error: '未授权的请求' } satisfies LibraryListPayload
      }
      return this.listPayload()
    })

    ipcMain.handle(IPC_CHANNELS.libraryAddDropped, async (event, raw: unknown, rawFolderId?: unknown) => {
      if (!this.windowManager.isTrustedSender(event)) {
        return { added: [], duplicates: [], failed: [] } satisfies AddDroppedResult
      }
      return this.addDropped(raw, rawFolderId)
    })

    ipcMain.handle(IPC_CHANNELS.libraryDragOut, async (event, raw: unknown) => {
      if (!this.windowManager.isTrustedSender(event)) {
        return { ok: false, error: '未授权的请求' } satisfies DragOutResult
      }
      return this.handleDragOut(raw)
    })

    ipcMain.on(IPC_CHANNELS.librarySetDragIn, (event, active: unknown) => {
      if (!this.windowManager.isTrustedSender(event)) return
      this.windowManager.setDragBlocker('dragIn', active === true)
    })

    // Internal card drags (move / copy onto folders) also hold the panel open.
    ipcMain.on(IPC_CHANNELS.librarySetInternalDrag, (event, active: unknown) => {
      if (!this.windowManager.isTrustedSender(event)) return
      this.windowManager.setDragBlocker('internalDrag', active === true)
    })

    // A drop that yielded nothing still needs a moment on screen so the user
    // can read why it was skipped.
    ipcMain.on(IPC_CHANNELS.libraryDropSkipped, (event) => {
      if (!this.windowManager.isTrustedSender(event)) return
      this.windowManager.deferAutoHide(DROP_GRACE_MS)
    })

    // Thumbnails are generated lazily: the renderer only asks for items that
    // actually entered the virtualised viewport.
    ipcMain.on(IPC_CHANNELS.libraryRequestThumbs, (event, raw: unknown) => {
      if (!this.windowManager.isTrustedSender(event)) return
      if (this.migrating) return
      const ids = parseIds(raw, 256)
      for (const id of ids) this.thumbnails?.ensure(id)
    })

    const handle = <T>(
      channel: string,
      unauthorized: T,
      onError: (error: unknown) => T,
      fn: (...args: unknown[]) => T | Promise<T>
    ): void => {
      ipcMain.handle(channel, async (event, ...args: unknown[]) => {
        if (!this.windowManager.isTrustedSender(event)) return unauthorized
        try {
          return await fn(...args)
        } catch (error) {
          log.error('library', `${channel} failed unexpectedly`, error)
          return onError(error)
        }
      })
    }

    handle<FolderMutationResult>(
      IPC_CHANNELS.libraryCreateFolder,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `新建文件夹失败：${describeError(error)}` }),
      (parentId, name) => this.handleCreateFolder(parentId, name)
    )

    handle<FolderMutationResult>(
      IPC_CHANNELS.libraryRenameFolder,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `重命名失败：${describeError(error)}` }),
      (id, name) => this.handleRenameFolder(id, name)
    )

    handle<DeleteFolderResult>(
      IPC_CHANNELS.libraryDeleteFolder,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `删除文件夹失败：${describeError(error)}` }),
      (id) => this.handleDeleteFolder(id)
    )

    handle<ItemMutationResult>(
      IPC_CHANNELS.libraryRenameItem,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `重命名失败：${describeError(error)}` }),
      (id, name) => this.handleRenameItem(id, name)
    )

    handle<DeleteItemsResult>(
      IPC_CHANNELS.libraryDeleteItems,
      { ok: false, deleted: 0, failed: [], error: '未授权的请求' },
      (error) => ({ ok: false, deleted: 0, failed: [], error: `删除失败：${describeError(error)}` }),
      (ids, options) => this.handleDeleteItems(ids, options)
    )

    handle<MoveItemsResult>(
      IPC_CHANNELS.libraryMoveItems,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `移动失败：${describeError(error)}` }),
      (ids, target) => this.handleMoveItems(ids, target)
    )

    handle<FolderMutationResult>(
      IPC_CHANNELS.libraryMoveFolder,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `移动文件夹失败：${describeError(error)}` }),
      (id, targetParent) => this.handleMoveFolder(id, targetParent)
    )

    handle<CopyItemsResult>(
      IPC_CHANNELS.libraryCopyItems,
      { ok: false, items: [], failed: [], error: '未授权的请求' },
      (error) => ({ ok: false, items: [], failed: [], error: `复制失败：${describeError(error)}` }),
      (ids, target) => this.handleCopyItems(ids, target)
    )

    handle<SimpleResult>(
      IPC_CHANNELS.libraryOpenItem,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `无法打开：${describeError(error)}` }),
      (id) => this.handleOpenItem(id)
    )

    handle<SimpleResult>(
      IPC_CHANNELS.libraryRevealItem,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `无法在资源管理器中显示：${describeError(error)}` }),
      (id) => this.handleRevealItem(id)
    )

    handle<PathResult>(IPC_CHANNELS.libraryCopyItemPath, { ok: false, error: '未授权的请求' }, (error) => ({
      ok: false,
      error: `复制路径失败：${describeError(error)}`
    }), (id) => this.handleCopyItemPath(id))

    handle<MigrateLibraryResult>(
      IPC_CHANNELS.libraryMigrate,
      { ok: false, error: '未授权的请求' },
      (error) => ({ ok: false, error: `迁移失败：${describeError(error)}` }),
      (targetDir) => this.handleMigrate(targetDir)
    )
  }
}
