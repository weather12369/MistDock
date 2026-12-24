import { createHash, randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  MAX_COPY_FILE_BYTES,
  MAX_WEB_IMAGE_BYTES,
  extensionFromName,
  formatFileSize,
  imageExtForMime,
  looksLikeImageExt,
  mimeForExt,
  mimeIsImage,
  normalizeHttpUrl,
  sanitizeFileName,
  sniffImageExt,
  webImageNameFromUrl,
  type DropDuplicate,
  type DropEntry,
  type DropFailure
} from '@shared/library'
import { log } from '../logger'
import {
  bytesSourceKey,
  itemRelPath,
  localSourceKey,
  urlSourceKey,
  type LibraryLayout
} from './layout'
import type { LibraryRepository, StoredItem } from './repository'

export type ImageFetchResult =
  | { ok: true; contentType: string; bytes: Uint8Array; finalUrl: string }
  | { ok: false; reason: string }

export interface ImporterDeps {
  layout: LibraryLayout
  repo: LibraryRepository
  /** Read on every import so config edits apply without a restart. */
  getStorageMode: () => 'reference' | 'copy'
  fetchImage: (url: string) => Promise<ImageFetchResult>
  now?: () => number
  newId?: () => string
  /** Called after a row was committed (thumbnail scheduling). */
  onItemAdded?: (item: StoredItem) => void
}

export interface ImportOutcome {
  added: StoredItem[]
  duplicates: DropDuplicate[]
  failed: DropFailure[]
}

const MAX_DECODE_BYTES = 128 * 1024 * 1024

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function describeFsError(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null)?.code ?? ''
  switch (code) {
    case 'ENOENT':
      return '文件不存在或已被移动'
    case 'EACCES':
    case 'EPERM':
      return '没有读取该文件的权限'
    case 'EBUSY':
      return '文件正被其他程序占用'
    case 'ENOSPC':
      return '磁盘空间不足'
    case 'ENAMETOOLONG':
      return '文件路径过长'
    case 'EROFS':
      return '目标磁盘为只读'
    default:
      return code ? `读取出错（${code}）` : '未知错误'
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  const message = String((error as Error | null)?.message ?? error)
  return /UNIQUE constraint failed/i.test(message)
}

export class LibraryImporter {
  private readonly deps: ImporterDeps
  private readonly now: () => number
  private readonly newId: () => string
  private lastTimestamp = 0

  constructor(deps: ImporterDeps) {
    this.deps = deps
    this.now = deps.now ?? (() => Date.now())
    this.newId = deps.newId ?? (() => randomUUID())
  }

  async addEntries(entries: DropEntry[], folderId: string | null = null): Promise<ImportOutcome> {
    const outcome: ImportOutcome = { added: [], duplicates: [], failed: [] }
    if (entries.length === 0) return outcome
    // Give earlier entries slightly newer timestamps so they appear first in
    // the newest-first listing and preserve the order the user dropped them.
    const base = Math.max(this.now(), this.lastTimestamp + 1) + entries.length - 1
    this.lastTimestamp = base
    for (let index = 0; index < entries.length; index += 1) {
      const createdAt = base - index
      try {
        await this.addOne(entries[index], createdAt, folderId, outcome)
      } catch (error) {
        const label = this.labelFor(entries[index])
        outcome.failed.push({ name: label, reason: describeFsError(error) })
      }
    }
    return outcome
  }

  private labelFor(entry: DropEntry): string {
    if (entry.kind === 'path') return path.basename(entry.path) || entry.path
    if (entry.kind === 'bytes') return entry.name || '网页图片'
    return webImageNameFromUrl(entry.urls[0] ?? '') || '网页图片'
  }

  private fail(outcome: ImportOutcome, name: string, reason: string): void {
    outcome.failed.push({ name, reason })
  }

  private duplicate(outcome: ImportOutcome, name: string, existing: StoredItem): void {
    outcome.duplicates.push({ name, itemId: existing.id })
  }

  private async addOne(
    entry: DropEntry,
    createdAt: number,
    folderId: string | null,
    outcome: ImportOutcome
  ): Promise<void> {
    if (entry.kind === 'path') return this.addLocalPath(entry.path, createdAt, folderId, outcome)
    if (entry.kind === 'bytes') return this.addByteImage(entry, createdAt, folderId, outcome)
    return this.addUrlImage(entry.urls, createdAt, folderId, outcome)
  }

  // -------------------------------------------------------------------------
  // Local files (reference / copy)
  // -------------------------------------------------------------------------

  private async addLocalPath(
    rawPath: string,
    createdAt: number,
    folderId: string | null,
    outcome: ImportOutcome
  ): Promise<void> {
    const { repo } = this.deps
    const abs = path.resolve(rawPath)
    const baseName = path.basename(abs) || abs
    let stat: Awaited<ReturnType<typeof fs.stat>>
    try {
      stat = await fs.stat(abs)
    } catch (error) {
      this.fail(outcome, baseName, describeFsError(error))
      return
    }
    if (stat.isDirectory()) {
      this.fail(outcome, baseName, '暂不支持直接拖入文件夹')
      return
    }
    if (!stat.isFile()) {
      this.fail(outcome, baseName, '不是普通文件')
      return
    }

    const sourceKey = localSourceKey(abs)
    const existing = repo.findBySourceKey(sourceKey)
    if (existing) {
      this.duplicate(outcome, baseName, existing)
      return
    }

    const mode = this.deps.getStorageMode()
    if (mode === 'copy' && stat.size > MAX_COPY_FILE_BYTES) {
      this.fail(
        outcome,
        baseName,
        `文件超过 ${formatFileSize(MAX_COPY_FILE_BYTES)} 上限，复制模式无法收录`
      )
      return
    }

    const id = this.newId()
    const ext = extensionFromName(baseName)
    const isReference = mode !== 'copy'
    let relPath: string | null = null
    let copied = false

    try {
      if (!isReference) {
        const safeName = sanitizeFileName(baseName, `file-${id.slice(0, 8)}`)
        relPath = await this.copyIntoLibrary(abs, id, safeName)
        copied = true
      }
      const item: StoredItem = {
        id,
        name: baseName,
        ext,
        mime: mimeForExt(ext),
        source: 'local',
        storage: isReference ? 'reference' : 'copy',
        sourceKey,
        originalPath: abs,
        relPath: isReference ? null : relPath,
        sourceUrl: null,
        size: stat.size,
        thumbState: 'pending',
        thumbRelPath: null,
        thumbVersion: 0,
        folderId,
        createdAt,
        updatedAt: createdAt
      }
      try {
        repo.insert(item)
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          const raced = repo.findBySourceKey(sourceKey)
          if (raced) {
            this.duplicate(outcome, baseName, raced)
            if (copied) await this.cleanupCopiedDir(id)
            return
          }
        }
        throw error
      }
      outcome.added.push(item)
      this.deps.onItemAdded?.(item)
    } catch (error) {
      if (copied) await this.cleanupCopiedDir(id)
      this.fail(outcome, baseName, describeFsError(error))
    }
  }

  // -------------------------------------------------------------------------
  // Browser-provided image bytes
  // -------------------------------------------------------------------------

  private async addByteImage(
    entry: Extract<DropEntry, { kind: 'bytes' }>,
    createdAt: number,
    folderId: string | null,
    outcome: ImportOutcome
  ): Promise<void> {
    const { repo } = this.deps
    const bytes = entry.bytes
    const label = entry.name || '网页图片'
    if (bytes.byteLength === 0) {
      this.fail(outcome, label, '图片内容为空')
      return
    }
    if (bytes.byteLength > MAX_WEB_IMAGE_BYTES) {
      this.fail(outcome, label, `图片超过 ${formatFileSize(MAX_WEB_IMAGE_BYTES)} 上限`)
      return
    }
    const sniffed = sniffImageExt(bytes)
    const namedExt = extensionFromName(entry.name)
    const mimeExt = imageExtForMime(entry.mime)
    if (!sniffed && !mimeExt && !looksLikeImageExt(namedExt)) {
      this.fail(outcome, label, '不是受支持的图片格式')
      return
    }
    const ext = sniffed ?? mimeExt ?? namedExt
    const mime = mimeIsImage(entry.mime) ? entry.mime : mimeForExt(ext)
    const finalName = this.withImageExtension(entry.name, ext)
    const hash = sha256(bytes)
    // Browser bytes are deduplicated by content, so dragging the same image
    // twice (even from different pages) does not create duplicates.
    const sourceKey = bytesSourceKey(hash)
    const existing = repo.findBySourceKey(sourceKey)
    if (existing) {
      log.debug(
        'library',
        `bytes duplicate: name=${finalName} size=${bytes.byteLength} key=${sourceKey} existing=${existing.name} key=${existing.sourceKey}`
      )
      this.duplicate(outcome, finalName, existing)
      return
    }
    await this.storeFetchedImage({
      bytes,
      name: finalName,
      ext,
      mime,
      sourceKey,
      sourceUrl: entry.sourceUrl ?? null,
      createdAt,
      folderId,
      outcome
    })
  }

  // -------------------------------------------------------------------------
  // Web image URLs
  // -------------------------------------------------------------------------

  private async addUrlImage(
    urls: string[],
    createdAt: number,
    folderId: string | null,
    outcome: ImportOutcome
  ): Promise<void> {
    const { repo, fetchImage } = this.deps
    const candidates: string[] = []
    for (const raw of urls) {
      const normalized = normalizeHttpUrl(raw)
      if (normalized && !candidates.includes(normalized)) candidates.push(normalized)
    }
    if (candidates.length === 0) return
    for (const url of candidates) {
      const existing = repo.findBySourceKey(urlSourceKey(url))
      if (existing) {
        this.duplicate(outcome, existing.name, existing)
        return
      }
    }

    let fetched: Extract<ImageFetchResult, { ok: true }> | null = null
    let usedUrl = candidates[0]
    let detectedExt: string | null = null
    let lastReason = '无法下载图片'
    for (const url of candidates) {
      const result = await fetchImage(url)
      if (!result.ok) {
        lastReason = result.reason
        continue
      }
      if (result.bytes.byteLength === 0) {
        lastReason = '下载内容为空'
        continue
      }
      if (result.bytes.byteLength > MAX_WEB_IMAGE_BYTES) {
        lastReason = `图片超过 ${formatFileSize(MAX_WEB_IMAGE_BYTES)} 上限`
        continue
      }
      const sniffed = sniffImageExt(result.bytes)
      const mimeExt = imageExtForMime(result.contentType)
      if (!sniffed && !mimeExt) {
        lastReason = '链接内容不是图片'
        continue
      }
      fetched = result
      usedUrl = url
      detectedExt = sniffed ?? mimeExt
      break
    }

    const label = webImageNameFromUrl(usedUrl) || '网页图片'
    if (!fetched || !detectedExt) {
      this.fail(outcome, label, lastReason)
      return
    }

    const ext = detectedExt
    const mime = mimeIsImage(fetched.contentType) ? fetched.contentType : mimeForExt(ext)
    const finalName = this.withImageExtension(label, ext)
    const sourceKey = urlSourceKey(usedUrl)
    const existing = repo.findBySourceKey(sourceKey)
    if (existing) {
      this.duplicate(outcome, finalName, existing)
      return
    }
    await this.storeFetchedImage({
      bytes: fetched.bytes,
      name: finalName,
      ext,
      mime,
      sourceKey,
      sourceUrl: usedUrl,
      createdAt,
      folderId,
      outcome
    })
  }

  private async storeFetchedImage(args: {
    bytes: Uint8Array
    name: string
    ext: string
    mime: string
    sourceKey: string
    sourceUrl: string | null
    createdAt: number
    folderId: string | null
    outcome: ImportOutcome
  }): Promise<void> {
    const { repo } = this.deps
    const { bytes, outcome } = args
    const id = this.newId()
    const safeName = sanitizeFileName(args.name, `网页图片-${id.slice(0, 8)}.${args.ext}`)
    let copied = false
    try {
      const relPath = await this.writeIntoLibrary(id, safeName, bytes)
      copied = true
      const item: StoredItem = {
        id,
        name: safeName,
        ext: args.ext,
        mime: args.mime,
        source: 'web',
        storage: 'fetched',
        sourceKey: args.sourceKey,
        originalPath: null,
        relPath,
        sourceUrl: args.sourceUrl,
        size: bytes.byteLength,
        thumbState: 'pending',
        thumbRelPath: null,
        thumbVersion: 0,
        folderId: args.folderId,
        createdAt: args.createdAt,
        updatedAt: args.createdAt
      }
      try {
        repo.insert(item)
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          await this.cleanupCopiedDir(id)
          const raced = repo.findBySourceKey(args.sourceKey)
          if (raced) {
            this.duplicate(outcome, safeName, raced)
            return
          }
        }
        throw error
      }
      outcome.added.push(item)
      this.deps.onItemAdded?.(item)
    } catch (error) {
      if (copied) await this.cleanupCopiedDir(id)
      this.fail(outcome, safeName, describeFsError(error))
    }
  }

  // -------------------------------------------------------------------------
  // File-system helpers
  // -------------------------------------------------------------------------

  private withImageExtension(rawName: string, ext: string): string {
    const cleaned = sanitizeFileName(rawName || '网页图片', `网页图片.${ext}`)
    const current = extensionFromName(cleaned)
    if (current && looksLikeImageExt(current)) return cleaned
    const stripped = current ? cleaned.slice(0, cleaned.length - current.length - 1) : cleaned
    const base = sanitizeFileName(stripped || '网页图片', '网页图片')
    return `${base}.${ext}`
  }

  private async writeIntoLibrary(id: string, safeName: string, bytes: Uint8Array): Promise<string> {
    const { layout } = this.deps
    const tmpFile = path.join(layout.tmpDir, `${id}.part`)
    const itemDir = path.join(layout.filesDir, id)
    await fs.writeFile(tmpFile, bytes)
    try {
      await fs.mkdir(itemDir, { recursive: true })
      await fs.rename(tmpFile, path.join(itemDir, safeName))
    } catch (error) {
      await fs.rm(tmpFile, { force: true }).catch(() => undefined)
      await fs.rm(itemDir, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
    return itemRelPath(id, safeName)
  }

  private async copyIntoLibrary(sourcePath: string, id: string, safeName: string): Promise<string> {
    const { layout } = this.deps
    const tmpFile = path.join(layout.tmpDir, `${id}.part`)
    const itemDir = path.join(layout.filesDir, id)
    await fs.copyFile(sourcePath, tmpFile)
    try {
      await fs.mkdir(itemDir, { recursive: true })
      await fs.rename(tmpFile, path.join(itemDir, safeName))
    } catch (error) {
      await fs.rm(tmpFile, { force: true }).catch(() => undefined)
      await fs.rm(itemDir, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
    return itemRelPath(id, safeName)
  }

  private async cleanupCopiedDir(id: string): Promise<void> {
    const { layout } = this.deps
    await fs.rm(path.join(layout.filesDir, id), { recursive: true, force: true }).catch(() => undefined)
    await fs.rm(path.join(layout.tmpDir, `${id}.part`), { force: true }).catch(() => undefined)
  }
}

export { MAX_DECODE_BYTES }
