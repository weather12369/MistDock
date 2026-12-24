import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  THUMBNAIL_CONCURRENCY,
  THUMBNAIL_JPEG_QUALITY,
  THUMBNAIL_MAX_SIZE
} from '@shared/library'
import { resolveLibraryRelPath, thumbRelPath, type LibraryLayout } from './layout'
import type { LibraryRepository, StoredItem } from './repository'

/** Structural subset of Electron.NativeImage used by the thumbnail pipeline. */
export interface NativeImageLike {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  toPNG(): Buffer
  toJPEG(quality: number): Buffer
  toBitmap(): Buffer
  resize(options: { width?: number; height?: number; quality?: 'good' | 'better' | 'best' }): NativeImageLike
}

export interface ThumbnailDeps {
  layout: LibraryLayout
  repo: LibraryRepository
  nativeImage: {
    createThumbnailFromPath(path: string, size: { width: number; height: number }): Promise<NativeImageLike>
    createFromPath(path: string): NativeImageLike
    createFromBuffer(buffer: Buffer): NativeImageLike
  }
  getFileIcon(path: string, options: { size: 'small' | 'normal' | 'large' }): Promise<NativeImageLike>
  concurrency?: number
  now?: () => number
  onUpdated?: (id: string) => void
  log?: (message: string, error?: unknown) => void
  maxDecodeBytes?: number
}

const DEFAULT_MAX_DECODE_BYTES = 128 * 1024 * 1024

/** Shrinks an image whose longest side exceeds `max`, preserving aspect ratio. */
export function boundImage<T extends NativeImageLike>(image: T, max: number = THUMBNAIL_MAX_SIZE): T {
  const { width, height } = image.getSize()
  if (width <= 0 || height <= 0) return image
  if (width <= max && height <= max) return image
  try {
    if (width >= height) return image.resize({ width: max, quality: 'best' }) as T
    return image.resize({ height: max, quality: 'best' }) as T
  } catch {
    return image
  }
}

/** True when the image actually has transparent pixels (alpha below 16/255). */
export function hasTransparentPixels(image: NativeImageLike): boolean {
  try {
    const { width, height } = image.getSize()
    if (width * height > 4_000_000) return false
    const bitmap = image.toBitmap()
    for (let i = 3; i < bitmap.length; i += 4) {
      if (bitmap[i] < 16) return true
    }
  } catch {
    // Treat as opaque when the bitmap cannot be inspected.
  }
  return false
}

export class ThumbnailService {
  private readonly layout: LibraryLayout
  private readonly repo: LibraryRepository
  private readonly nativeImage: ThumbnailDeps['nativeImage']
  private readonly getFileIcon: ThumbnailDeps['getFileIcon']
  private readonly concurrency: number
  private readonly now: () => number
  private readonly onUpdated?: (id: string) => void
  private readonly log?: (message: string, error?: unknown) => void
  private readonly maxDecodeBytes: number

  private readonly queue: string[] = []
  private readonly queued = new Set<string>()
  private readonly inFlight = new Set<string>()
  private active = 0
  private closed = false

  constructor(deps: ThumbnailDeps) {
    this.layout = deps.layout
    this.repo = deps.repo
    this.nativeImage = deps.nativeImage
    this.getFileIcon = deps.getFileIcon
    this.concurrency = Math.max(1, deps.concurrency ?? THUMBNAIL_CONCURRENCY)
    this.now = deps.now ?? (() => Date.now())
    this.onUpdated = deps.onUpdated
    this.log = deps.log
    this.maxDecodeBytes = deps.maxDecodeBytes ?? DEFAULT_MAX_DECODE_BYTES
  }

  /** Queues a pending item for thumbnail generation. Cheap to call repeatedly. */
  ensure(id: string): void {
    if (this.closed) return
    const item = this.repo.get(id)
    if (!item || item.thumbState !== 'pending') return
    if (this.queued.has(id) || this.inFlight.has(id)) return
    this.queued.add(id)
    this.queue.push(id)
    this.pump()
  }

  /** Number of items waiting or being processed (for diagnostics and tests). */
  get pendingCount(): number {
    return this.queue.length + this.active
  }

  close(): void {
    this.closed = true
    this.queue.length = 0
    this.queued.clear()
  }

  private pump(): void {
    while (!this.closed && this.active < this.concurrency && this.queue.length > 0) {
      const id = this.queue.shift() as string
      this.queued.delete(id)
      this.inFlight.add(id)
      this.active += 1
      void this.run(id).finally(() => {
        this.inFlight.delete(id)
        this.active -= 1
        this.pump()
      })
    }
  }

  private async run(id: string): Promise<void> {
    try {
      await this.generate(id)
    } catch (error) {
      if (!this.closed) this.log?.(`thumbnail generation failed for ${id}`, error)
      this.markFailed(id)
    }
  }

  private resolveSourceFile(item: StoredItem): string | null {
    if (item.relPath) return resolveLibraryRelPath(this.layout, item.relPath)
    if (item.storage === 'reference' && item.originalPath) return item.originalPath
    return null
  }

  private async generate(id: string): Promise<void> {
    if (this.closed) return
    const item = this.repo.get(id)
    if (!item || item.thumbState !== 'pending') return
    const source = this.resolveSourceFile(item)
    if (!source) {
      this.markFailed(id)
      return
    }
    let size = 0
    try {
      const stat = await fs.stat(source)
      if (!stat.isFile()) {
        this.markFailed(id)
        return
      }
      size = stat.size
    } catch {
      this.markFailed(id)
      return
    }
    if (size === 0) {
      this.markFailed(id)
      return
    }

    // 1) OS thumbnail provider (Explorer / QuickLook): handles PNG/JPG/GIF/WebP/
    //    BMP/ICO and often PDF/video/design files depending on installed codecs.
    let image: NativeImageLike | null = null
    try {
      const candidate = await this.nativeImage.createThumbnailFromPath(source, {
        width: THUMBNAIL_MAX_SIZE,
        height: THUMBNAIL_MAX_SIZE
      })
      if (candidate && !candidate.isEmpty()) image = boundImage(candidate)
    } catch {
      // Fall through to the direct decoders below.
    }

    // 2) Direct decode for raster images (PNG / JPEG, whatever nativeImage supports).
    if (!image) {
      try {
        const direct = this.nativeImage.createFromPath(source)
        if (direct && !direct.isEmpty()) image = boundImage(direct)
      } catch {
        // ignore
      }
    }
    if (!image && size <= this.maxDecodeBytes) {
      try {
        const buffer = await fs.readFile(source)
        const decoded = this.nativeImage.createFromBuffer(buffer)
        if (decoded && !decoded.isEmpty()) image = boundImage(decoded)
      } catch {
        // ignore
      }
    }

    if (image) {
      await this.saveImage(id, image)
      return
    }

    // 3) System file-type icon.
    try {
      const icon = await this.getFileIcon(source, {
        size: 'large'
      })
      if (icon && !icon.isEmpty()) {
        await this.saveImage(id, icon, 'png')
        return
      }
    } catch {
      // ignore
    }

    this.markFailed(id)
  }

  private async saveImage(id: string, image: NativeImageLike, forceFormat?: 'png'): Promise<void> {
    const transparent = forceFormat === 'png' || hasTransparentPixels(image)
    const ext: 'jpg' | 'png' = transparent ? 'png' : 'jpg'
    const data = ext === 'png' ? image.toPNG() : image.toJPEG(THUMBNAIL_JPEG_QUALITY)
    if (!data || data.byteLength === 0) throw new Error('encoder returned no data')
    const fileName = path.basename(thumbRelPath(id, ext))
    const target = path.join(this.layout.thumbsDir, fileName)
    const tmp = path.join(this.layout.thumbsDir, `.${fileName}.${process.pid}.tmp`)
    await fs.writeFile(tmp, data)
    try {
      await fs.rename(tmp, target)
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined)
      throw error
    }
    if (!this.markReady(id, thumbRelPath(id, ext))) {
      // The item was deleted while its thumbnail was being generated; do not
      // leave an orphaned file behind.
      await fs.rm(target, { force: true }).catch(() => undefined)
    }
  }

  private markReady(id: string, relPath: string): boolean {
    if (this.closed) return false
    const version = this.now()
    const changed = this.repo.setThumb(id, 'ready', relPath, version)
    if (changed) this.onUpdated?.(id)
    return changed
  }

  private markFailed(id: string): void {
    if (this.closed) return
    const version = this.now()
    const changed = this.repo.setThumb(id, 'failed', null, version)
    if (changed) this.onUpdated?.(id)
  }
}
