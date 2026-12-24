import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ensureLibraryDirs,
  getLibraryLayout,
  resolveLibraryRelPath,
  type LibraryLayout
} from '../src/main/library/layout'
import { openLibraryDatabase } from '../src/main/library/db'
import { LibraryRepository, type StoredItem } from '../src/main/library/repository'
import {
  ThumbnailService,
  boundImage,
  hasTransparentPixels,
  type NativeImageLike
} from '../src/main/library/thumbnails'

interface FakeImage extends NativeImageLike {
  resizeCalls: Array<{ width?: number; height?: number; quality?: string }>
}

function fakeImage(width: number, height: number, transparent = false): FakeImage {
  const resizeCalls: FakeImage['resizeCalls'] = []
  return {
    resizeCalls,
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    toPNG: () => Buffer.from([0x89, 0x50, 0x4e, 0x47, width & 0xff, height & 0xff]),
    toJPEG: (quality: number) => Buffer.from([0xff, 0xd8, quality & 0xff, width & 0xff, height & 0xff]),
    toBitmap: () => {
      const bitmap = Buffer.alloc(width * height * 4, 255)
      if (transparent) bitmap[3] = 0
      return bitmap
    },
    resize: (options) => {
      resizeCalls.push(options)
      const nextWidth =
        options.width ?? Math.max(1, Math.round((width * (options.height ?? height)) / height))
      const nextHeight =
        options.height ?? Math.max(1, Math.round((height * (options.width ?? width)) / width))
      return fakeImage(nextWidth, nextHeight, transparent)
    }
  }
}

function emptyImage(): NativeImageLike {
  return {
    isEmpty: () => true,
    getSize: () => ({ width: 0, height: 0 }),
    toPNG: () => Buffer.alloc(0),
    toJPEG: () => Buffer.alloc(0),
    toBitmap: () => Buffer.alloc(0),
    resize: () => emptyImage()
  }
}

let tmpRoot = ''
let layout: LibraryLayout
let db: DatabaseSync
let repo: LibraryRepository
let clock = 5000
let sourceFile = ''

function seedItem(id: string, overrides: Partial<StoredItem> = {}): StoredItem {
  const item: StoredItem = {
    id,
    name: `${id}.png`,
    ext: 'png',
    mime: 'image/png',
    source: 'local',
    storage: 'reference',
    sourceKey: `local:${id}`,
    originalPath: sourceFile,
    relPath: null,
    sourceUrl: null,
    size: 10,
    thumbState: 'pending',
    thumbRelPath: null,
    thumbVersion: 0,
    folderId: null,
    createdAt: 100,
    updatedAt: 100,
    ...overrides
  }
  repo.insert(item)
  return item
}

function makeService(overrides: {
  createThumbnailFromPath?: (p: string, size: { width: number; height: number }) => Promise<NativeImageLike>
  createFromPath?: (p: string) => NativeImageLike
  createFromBuffer?: (b: Buffer) => NativeImageLike
  getFileIcon?: (p: string, o: { size: 'small' | 'normal' | 'large' }) => Promise<NativeImageLike>
  concurrency?: number
} = {}): { service: ThumbnailService; onUpdated: ReturnType<typeof vi.fn>; log: ReturnType<typeof vi.fn> } {
  const onUpdated = vi.fn()
  const log = vi.fn()
  const service = new ThumbnailService({
    layout,
    repo,
    nativeImage: {
      createThumbnailFromPath: overrides.createThumbnailFromPath ?? (async () => fakeImage(512, 512)),
      createFromPath: overrides.createFromPath ?? (() => emptyImage()),
      createFromBuffer: overrides.createFromBuffer ?? (() => emptyImage())
    },
    getFileIcon: overrides.getFileIcon ?? (async () => emptyImage()),
    concurrency: overrides.concurrency ?? 2,
    now: () => {
      clock += 1
      return clock
    },
    onUpdated,
    log
  })
  return { service, onUpdated, log }
}

async function settle(service: ThumbnailService): Promise<void> {
  await vi.waitFor(() => {
    expect(service.pendingCount).toBe(0)
  })
}

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'mistdock-thumbs-'))
  layout = getLibraryLayout(path.join(tmpRoot, 'library'))
  ensureLibraryDirs(layout)
  const opened = openLibraryDatabase(layout.dbPath)
  db = opened.db
  repo = new LibraryRepository(db)
  sourceFile = path.join(tmpRoot, 'source.png')
  writeFileSync(sourceFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))
})

afterEach(() => {
  try {
    db.close()
  } catch {
    // already closed
  }
  rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('thumbnail image helpers', () => {
  it('bounds oversized images on their longest side without distorting aspect ratio', () => {
    const wide = fakeImage(1024, 512)
    const boundedWide = boundImage(wide, 512)
    expect(wide.resizeCalls).toEqual([{ width: 512, quality: 'best' }])
    expect(boundedWide.getSize()).toEqual({ width: 512, height: 256 })

    const tall = fakeImage(300, 1200)
    boundImage(tall, 512)
    expect(tall.resizeCalls).toEqual([{ height: 512, quality: 'best' }])

    const small = fakeImage(200, 150)
    expect(boundImage(small, 512)).toBe(small)
    expect(small.resizeCalls).toEqual([])
  })

  it('detects real transparency in the alpha channel', () => {
    expect(hasTransparentPixels(fakeImage(4, 4, true))).toBe(true)
    expect(hasTransparentPixels(fakeImage(4, 4, false))).toBe(false)
    expect(
      hasTransparentPixels({
        ...fakeImage(2, 2),
        toBitmap: () => {
          throw new Error('no bitmap')
        }
      })
    ).toBe(false)
  })
})

describe('ThumbnailService', () => {
  it('generates a JPEG for opaque images and updates the repository', async () => {
    const item = seedItem('opaque')
    const { service, onUpdated } = makeService({
      createThumbnailFromPath: async () => fakeImage(1024, 512, false)
    })
    service.ensure(item.id)
    await settle(service)

    const stored = repo.get(item.id)
    expect(stored?.thumbState).toBe('ready')
    expect(stored?.thumbRelPath).toBe(`thumbs/${item.id}.jpg`)
    expect(stored?.thumbVersion).toBe(clock)
    const abs = resolveLibraryRelPath(layout, stored?.thumbRelPath as string) as string
    expect(existsSync(abs)).toBe(true)
    expect(Array.from(readFileSync(abs)).slice(0, 3)).toEqual([0xff, 0xd8, 82])
    expect(onUpdated).toHaveBeenCalledWith(item.id)
  })

  it('generates a PNG when the thumbnail has transparent pixels', async () => {
    const item = seedItem('alpha')
    const { service } = makeService({
      createThumbnailFromPath: async () => fakeImage(512, 512, true)
    })
    service.ensure(item.id)
    await settle(service)
    const stored = repo.get(item.id)
    expect(stored?.thumbRelPath).toBe(`thumbs/${item.id}.png`)
    const abs = resolveLibraryRelPath(layout, stored?.thumbRelPath as string) as string
    expect(Array.from(readFileSync(abs)).slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  it('falls back to nativeImage.createFromPath when the OS thumbnail provider fails', async () => {
    const item = seedItem('direct')
    const { service } = makeService({
      createThumbnailFromPath: async () => {
        throw new Error('Failed to get thumbnail from local thumbnail cache reference')
      },
      createFromPath: () => fakeImage(800, 800, false)
    })
    service.ensure(item.id)
    await settle(service)
    expect(repo.get(item.id)?.thumbState).toBe('ready')
    expect(repo.get(item.id)?.thumbRelPath).toBe(`thumbs/${item.id}.jpg`)
  })

  it('falls back to the system file icon for files without a thumbnail', async () => {
    const item = seedItem('icon', { name: 'notes.txt', ext: 'txt', mime: 'text/plain' })
    const getFileIcon = vi.fn(async () => fakeImage(32, 32, false))
    const { service } = makeService({
      createThumbnailFromPath: async () => {
        throw new Error('no thumbnail')
      },
      getFileIcon
    })
    service.ensure(item.id)
    await settle(service)
    expect(getFileIcon).toHaveBeenCalledWith(sourceFile, { size: 'large' })
    expect(repo.get(item.id)?.thumbRelPath).toBe(`thumbs/${item.id}.png`)
    expect(repo.get(item.id)?.thumbState).toBe('ready')
  })

  it('marks an item failed when nothing can produce an image', async () => {
    const item = seedItem('none')
    const { service, onUpdated } = makeService({
      createThumbnailFromPath: async () => {
        throw new Error('no')
      },
      getFileIcon: async () => {
        throw new Error('no icon either')
      }
    })
    service.ensure(item.id)
    await settle(service)
    const stored = repo.get(item.id)
    expect(stored?.thumbState).toBe('failed')
    expect(stored?.thumbRelPath).toBeNull()
    expect(onUpdated).toHaveBeenCalledWith(item.id)
  })

  it('marks items with a missing source file as failed without calling the OS', async () => {
    const item = seedItem('missing', { originalPath: path.join(tmpRoot, 'gone.png') })
    const createThumbnailFromPath = vi.fn(async () => fakeImage(10, 10))
    const { service } = makeService({ createThumbnailFromPath })
    service.ensure(item.id)
    await settle(service)
    expect(createThumbnailFromPath).not.toHaveBeenCalled()
    expect(repo.get(item.id)?.thumbState).toBe('failed')
  })

  it('ignores items that are not pending and deduplicates repeated requests', async () => {
    const pending = seedItem('p')
    seedItem('done', { sourceKey: 'local:d', thumbState: 'ready', thumbRelPath: 'thumbs/done.jpg' })
    const createThumbnailFromPath = vi.fn(async () => fakeImage(512, 512))
    const { service } = makeService({ createThumbnailFromPath })
    service.ensure('done')
    service.ensure('does-not-exist')
    service.ensure(pending.id)
    service.ensure(pending.id)
    await settle(service)
    service.ensure(pending.id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(createThumbnailFromPath).toHaveBeenCalledTimes(1)
    expect(service.pendingCount).toBe(0)
  })

  it('never runs more generations than the configured concurrency', async () => {
    for (let i = 0; i < 5; i += 1) seedItem(`c${i}`)
    let active = 0
    let maxActive = 0
    const resolvers: Array<() => void> = []
    const { service } = makeService({
      concurrency: 2,
      createThumbnailFromPath: async () => {
        active += 1
        maxActive = Math.max(maxActive, active)
        await new Promise<void>((resolve) => resolvers.push(resolve))
        active -= 1
        return fakeImage(64, 64)
      }
    })
    for (let i = 0; i < 5; i += 1) service.ensure(`c${i}`)
    await vi.waitFor(() => expect(resolvers.length).toBe(2))
    expect(maxActive).toBe(2)
    const deadline = Date.now() + 5000
    while (service.pendingCount > 0 && Date.now() < deadline) {
      if (resolvers.length > 0) resolvers.shift()?.()
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    expect(service.pendingCount).toBe(0)
    expect(maxActive).toBe(2)
    expect(repo.list().every((entry) => entry.thumbState === 'ready')).toBe(true)
  })

  it('stops processing after close()', async () => {
    const item = seedItem('closed')
    const createThumbnailFromPath = vi.fn(async () => fakeImage(10, 10))
    const { service } = makeService({ createThumbnailFromPath })
    service.close()
    service.ensure(item.id)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(createThumbnailFromPath).not.toHaveBeenCalled()
    expect(repo.get(item.id)?.thumbState).toBe('pending')
  })
})
