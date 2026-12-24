import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const listeners = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const makeImage = (width: number, height: number): Record<string, unknown> => ({
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    toPNG: () => Buffer.from([0x89, 0x50, 0x4e, 0x47, width & 0xff]),
    toJPEG: () => Buffer.from([0xff, 0xd8, 82, width & 0xff]),
    toBitmap: () => Buffer.alloc(width * height * 4, 255),
    resize: (options: { width?: number; height?: number }) =>
      makeImage(options.width ?? width, options.height ?? height)
  })
  return {
    handlers,
    listeners,
    makeImage,
    ipcMain: {
      handle: vi.fn((channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, fn)
      }),
      on: vi.fn((channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) => {
        listeners.set(channel, fn)
      }),
      removeHandler: vi.fn(),
      removeListener: vi.fn()
    },
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    nativeImage: {
      createThumbnailFromPath: vi.fn(async () => makeImage(512, 512)),
      createFromPath: vi.fn(() => makeImage(96, 96)),
      createFromBuffer: vi.fn(() => makeImage(64, 64))
    },
    app: { getFileIcon: vi.fn(async () => makeImage(32, 32)) },
    net: {
      fetch: vi.fn(async (_url: string) => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'image/png' }),
        body: new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])]).stream()
      }))
    },
    clipboard: { writeText: vi.fn() },
    shell: {
      openPath: vi.fn(async () => ''),
      showItemInFolder: vi.fn(),
      trashItem: vi.fn(async () => undefined)
    },
    dialog: { showOpenDialog: vi.fn(async () => ({ canceled: true, filePaths: [] as string[] })) }
  }
})

vi.mock('electron', () => ({
  app: mocks.app,
  ipcMain: mocks.ipcMain,
  nativeImage: mocks.nativeImage,
  protocol: mocks.protocol,
  net: mocks.net,
  clipboard: mocks.clipboard,
  shell: mocks.shell,
  dialog: mocks.dialog
}))

vi.mock('../src/main/logger', () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }
}))

import { DROP_GRACE_MS, MAX_DRAG_OUT_ITEMS, type LibraryItem } from '@shared/library'
import type {
  CopyItemsResult,
  DeleteItemsResult,
  LibraryFolder,
  LibraryListPayload
} from '@shared/library'
import { IPC_CHANNELS } from '@shared/constants'
import { ConfigStore } from '../src/main/config'
import { LibraryService, type LibraryServiceDeps } from '../src/main/library/service'
import type { WindowManager } from '../src/main/window'

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6])

let tmpRoot = ''
let service: LibraryService | null = null
let configStore: ConfigStore
let libraryRoot = ''

interface Harness {
  service: LibraryService
  sent: Array<{ channel: string; payload: unknown }>
  blockerCalls: Array<[string, boolean]>
  deferAutoHide: ReturnType<typeof vi.fn>
  reassertTopmost: ReturnType<typeof vi.fn>
  startDragCalls: Array<{ file: string; files: string[]; icon: unknown }>
  dragInBlockersDuringStartDrag: boolean[]
  topmostGuardEvents: string[]
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>
  emit: (channel: string, ...args: unknown[]) => void
}

function createHarness(options: { libraryPath?: string; onStatusChanged?: () => void } = {}): Harness {
  mocks.handlers.clear()
  mocks.listeners.clear()
  mocks.protocol.handle.mockClear()
  mocks.nativeImage.createThumbnailFromPath.mockClear()
  mocks.app.getFileIcon.mockClear()
  mocks.clipboard.writeText.mockClear()
  mocks.shell.openPath.mockReset()
  mocks.shell.openPath.mockResolvedValue('')
  mocks.shell.showItemInFolder.mockClear()
  mocks.shell.trashItem.mockReset()
  mocks.shell.trashItem.mockResolvedValue(undefined)
  mocks.dialog.showOpenDialog.mockReset()
  mocks.dialog.showOpenDialog.mockResolvedValue({ canceled: true, filePaths: [] })
  mocks.net.fetch.mockClear()

  const sent: Harness['sent'] = []
  const blockerCalls: Harness['blockerCalls'] = []
  const startDragCalls: Harness['startDragCalls'] = []
  const dragInBlockersDuringStartDrag: boolean[] = []
  const deferAutoHide = vi.fn()
  const reassertTopmost = vi.fn()
  const topmostGuardEvents: string[] = []
  let dragOutActive = false

  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      isDestroyed: () => false,
      startDrag: (item: { file: string; files: string[]; icon: unknown }) => {
        dragInBlockersDuringStartDrag.push(dragOutActive)
        topmostGuardEvents.push('startDrag')
        startDragCalls.push(item)
      }
    }
  }

  const windowManager = {
    isTrustedSender: () => true,
    getBrowserWindow: () => fakeWindow,
    setDragBlocker: (kind: string, active: boolean) => {
      blockerCalls.push([kind, active])
      if (kind === 'dragOut') dragOutActive = active
    },
    sendToRenderer: (channel: string, payload: unknown) => {
      sent.push({ channel, payload })
    },
    deferAutoHide,
    beginTopmostGuard: () => {
      topmostGuardEvents.push('guard-start')
    },
    endTopmostGuard: () => {
      topmostGuardEvents.push('guard-end')
    },
    maskHotkeyModifiersForDragOut: () => {
      topmostGuardEvents.push('mask-modifiers')
    },
    restoreHotkeyModifiersAfterDragOut: () => {
      topmostGuardEvents.push('restore-modifiers')
    },
    reassertTopmost
  } as unknown as WindowManager

  configStore = new ConfigStore(path.join(tmpRoot, 'userData'))
  libraryRoot = options.libraryPath ?? path.join(tmpRoot, 'library')
  configStore.update((draft) => {
    draft.storage.libraryPath = libraryRoot
    draft.storage.mode = 'reference'
  })

  const deps: LibraryServiceDeps = {
    configStore,
    windowManager,
    resourcesDir: path.join(process.cwd(), 'resources'),
    onStatusChanged: options.onStatusChanged
  }
  const created = new LibraryService(deps)
  created.init()
  service = created

  return {
    service: created,
    sent,
    blockerCalls,
    deferAutoHide,
    reassertTopmost,
    startDragCalls,
    dragInBlockersDuringStartDrag,
    topmostGuardEvents,
    invoke: (channel, ...args) => {
      const handler = mocks.handlers.get(channel)
      if (!handler) throw new Error(`no handler for ${channel}`)
      return Promise.resolve(handler({ sender: {} }, ...args)) as Promise<unknown>
    },
    emit: (channel, ...args) => {
      const listener = mocks.listeners.get(channel)
      if (!listener) throw new Error(`no listener for ${channel}`)
      listener({ sender: {} }, ...args)
    }
  }
}

function makeFile(name: string, content: string | Uint8Array = PNG_BYTES): string {
  const dir = path.join(tmpRoot, 'fixtures')
  mkdirSync(dir, { recursive: true })
  const file = path.join(dir, name)
  writeFileSync(file, content)
  return file
}

async function addPath(harness: Harness, file: string): Promise<LibraryItem> {
  const result = (await harness.invoke(IPC_CHANNELS.libraryAddDropped, [{ kind: 'path', path: file }])) as {
    added: LibraryItem[]
    failed: unknown[]
  }
  expect(result.failed).toEqual([])
  expect(result.added).toHaveLength(1)
  return result.added[0]
}

async function waitForItemUpdate(harness: Harness, id: string, predicate: (item: LibraryItem) => boolean): Promise<LibraryItem> {
  let found: LibraryItem | null = null
  await vi.waitFor(() => {
    const updates = harness.sent.filter((entry) => entry.channel === IPC_CHANNELS.libraryItemUpdated)
    for (const update of updates) {
      const item = (update.payload as { item: LibraryItem }).item
      if (item.id === id && predicate(item)) {
        found = item
        return
      }
    }
    throw new Error('item update not received yet')
  })
  return found as unknown as LibraryItem
}

function protocolHandler(): (request: unknown) => Promise<Response> | Response {
  const call = mocks.protocol.handle.mock.calls[0] as unknown as [string, (request: unknown) => Response]
  expect(call[0]).toBe('mistdock')
  return call[1]
}

beforeEach(() => {
  tmpRoot = mkdtempSync(path.join(os.tmpdir(), 'mistdock-service-'))
  mocks.protocol.handle.mockClear()
})

afterEach(() => {
  service?.close()
  service = null
  // Background thumbnail / DB work can still be releasing files for a moment.
  rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
})

describe('LibraryService', () => {
  it('opens the library, registers the protocol and lists an empty collection', async () => {
    const harness = createHarness()
    expect(mocks.protocol.handle).toHaveBeenCalledTimes(1)
    expect(existsSync(path.join(libraryRoot, 'library.db'))).toBe(true)
    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as {
      folders: unknown[]
      items: LibraryItem[]
      error: string | null
    }
    expect(list).toEqual({ folders: [], items: [], error: null })
  })

  it('adds a dropped file, broadcasts, grants the drop grace and generates thumbnails lazily', async () => {
    const harness = createHarness()
    const file = makeFile('示例 图片.png')

    const result = (await harness.invoke(IPC_CHANNELS.libraryAddDropped, [
      { kind: 'path', path: file }
    ])) as { added: LibraryItem[]; duplicates: unknown[]; failed: unknown[] }
    expect(result.failed).toEqual([])
    expect(result.duplicates).toEqual([])
    expect(result.added).toHaveLength(1)
    const item = result.added[0]
    expect(item).toMatchObject({
      name: '示例 图片.png',
      ext: 'png',
      kind: 'image',
      mime: 'image/png',
      source: 'local',
      storage: 'reference',
      size: PNG_BYTES.byteLength,
      thumbState: 'pending',
      thumbUrl: null,
      missing: false,
      sourceHost: null
    })
    expect(harness.deferAutoHide).toHaveBeenCalledWith(DROP_GRACE_MS)
    const changed = harness.sent.filter((entry) => entry.channel === IPC_CHANNELS.libraryChanged)
    expect(changed).toHaveLength(1)
    expect((changed[0].payload as { items: LibraryItem[] }).items.map((entry) => entry.id)).toEqual([item.id])

    // Thumbnails are not generated until the renderer asks for visible items.
    expect(mocks.nativeImage.createThumbnailFromPath).not.toHaveBeenCalled()
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [item.id, 'not-an-id', 42])
    const updated = await waitForItemUpdate(harness, item.id, (entry) => entry.thumbState === 'ready')
    expect(updated.thumbUrl).toMatch(new RegExp(`^mistdock://thumb/${item.id}\\?v=\\d+$`))
    expect(mocks.nativeImage.createThumbnailFromPath).toHaveBeenCalledTimes(1)

    // A second request for the already-ready item is a no-op.
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [item.id])
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mocks.nativeImage.createThumbnailFromPath).toHaveBeenCalledTimes(1)

    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as { items: LibraryItem[]; error: null }
    expect(list.error).toBeNull()
    expect(list.items[0].thumbUrl).toBe(updated.thumbUrl)
  })

  it('reports duplicates, invalid payloads and byte images with their source host', async () => {
    const harness = createHarness()
    const file = makeFile('dup.png')
    const first = await addPath(harness, file)

    const second = (await harness.invoke(IPC_CHANNELS.libraryAddDropped, [
      { kind: 'path', path: file }
    ])) as { added: LibraryItem[]; duplicates: Array<{ name: string; itemId: string }>; failed: unknown[] }
    expect(second.added).toEqual([])
    expect(second.duplicates).toEqual([{ name: 'dup.png', itemId: first.id }])

    const invalid = (await harness.invoke(IPC_CHANNELS.libraryAddDropped, 'nope')) as {
      added: LibraryItem[]
      failed: Array<{ name: string; reason: string }>
    }
    expect(invalid.added).toEqual([])
    expect(invalid.failed).toEqual([{ name: '拖入内容', reason: '拖入内容格式无效' }])

    const web = (await harness.invoke(IPC_CHANNELS.libraryAddDropped, [
      {
        kind: 'bytes',
        name: 'shot.png',
        mime: 'image/png',
        bytes: PNG_BYTES,
        sourceUrl: 'https://cdn.dribbble.com/users/1/shot.png'
      }
    ])) as { added: LibraryItem[]; failed: unknown[] }
    expect(web.failed).toEqual([])
    expect(web.added[0]).toMatchObject({
      name: 'shot.png',
      kind: 'image',
      source: 'web',
      storage: 'fetched',
      sourceHost: 'cdn.dribbble.com'
    })
    const copied = path.join(libraryRoot, 'files', web.added[0].id, 'shot.png')
    expect(existsSync(copied)).toBe(true)
    expect(Array.from(readFileSync(copied).subarray(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  it('hands real files plus a drag icon to webContents.startDrag and releases the blocker afterwards', async () => {
    const harness = createHarness()
    const file = makeFile('drag me.txt', 'drag content')
    const item = await addPath(harness, file)
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [item.id])
    await waitForItemUpdate(harness, item.id, (entry) => entry.thumbState === 'ready')
    const eventsBefore = harness.blockerCalls.length

    const result = (await harness.invoke(IPC_CHANNELS.libraryDragOut, [item.id])) as { ok: boolean }
    expect(result).toEqual({ ok: true })

    expect(harness.startDragCalls).toHaveLength(1)
    const dragged = harness.startDragCalls[0]
    expect(dragged.file).toBe(path.resolve(file))
    expect(dragged.files).toEqual([path.resolve(file)])
    // The thumbnail was resized to a 96 px drag image.
    expect(dragged.icon).toMatchObject({ getSize: expect.any(Function) })
    expect((dragged.icon as { getSize: () => { width: number } }).getSize().width).toBe(96)

    const dragBlockers = harness.blockerCalls.slice(eventsBefore).filter(([kind]) => kind === 'dragOut')
    expect(dragBlockers).toEqual([
      ['dragOut', true],
      ['dragOut', false]
    ])
    // The blocker was active while the OLE drag loop ran.
    expect(harness.dragInBlockersDuringStartDrag).toEqual([true])
    // A background topmost guard covers the blocking drag loop, and the hold
    // shortcut's modifiers are masked around startDrag so native drop targets
    // (Explorer/desktop) see a plain copy drag.
    expect(harness.topmostGuardEvents).toEqual([
      'guard-start',
      'mask-modifiers',
      'startDrag',
      'restore-modifiers',
      'guard-end'
    ])
    expect(harness.reassertTopmost).toHaveBeenCalledTimes(1)
  })

  it('tracks the drag-in hover blocker and grants the drop grace when a drop is skipped', async () => {
    const harness = createHarness()

    harness.emit(IPC_CHANNELS.librarySetDragIn, true)
    harness.emit(IPC_CHANNELS.librarySetDragIn, false)
    expect(harness.blockerCalls).toEqual([
      ['dragIn', true],
      ['dragIn', false]
    ])

    harness.emit(IPC_CHANNELS.libraryDropSkipped)
    expect(harness.deferAutoHide).toHaveBeenCalledTimes(1)
    expect(harness.deferAutoHide).toHaveBeenCalledWith(DROP_GRACE_MS)
  })

  it('refuses to drag out missing originals, unknown ids and malformed input', async () => {
    const harness = createHarness()
    const file = makeFile('gone.png')
    const item = await addPath(harness, file)
    unlinkSync(file)

    const missing = (await harness.invoke(IPC_CHANNELS.libraryDragOut, [item.id])) as {
      ok: boolean
      error?: string
    }
    expect(missing.ok).toBe(false)
    expect(missing.error).toContain('gone.png')
    expect(missing.error).toContain('移动或删除')
    expect(harness.startDragCalls).toHaveLength(0)

    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as { items: LibraryItem[] }
    expect(list.items[0].missing).toBe(true)

    const unknown = (await harness.invoke(IPC_CHANNELS.libraryDragOut, ['no-such-id'])) as {
      ok: boolean
      error?: string
    }
    expect(unknown).toEqual({ ok: false, error: '收藏项不存在或已被移除' })

    const empty = (await harness.invoke(IPC_CHANNELS.libraryDragOut, [42, null])) as {
      ok: boolean
      error?: string
    }
    expect(empty).toEqual({ ok: false, error: '没有可拖出的项目' })

    const tooMany = Array.from({ length: MAX_DRAG_OUT_ITEMS + 5 }, () => 'x')
    const capped = (await harness.invoke(IPC_CHANNELS.libraryDragOut, tooMany)) as { ok: boolean }
    expect(capped.ok).toBe(false)

    expect(harness.blockerCalls.filter(([kind]) => kind === 'dragOut')).toEqual([])
    expect(harness.startDragCalls).toHaveLength(0)
  })

  it('uses the copy storage mode from config on the next import', async () => {
    const harness = createHarness()
    configStore.update((draft) => {
      draft.storage.mode = 'copy'
    })
    const file = makeFile('design.txt', 'copy me')
    const item = await addPath(harness, file)
    expect(item.storage).toBe('copy')
    const copied = path.join(libraryRoot, 'files', item.id, 'design.txt')
    expect(readFileSync(copied, 'utf8')).toBe('copy me')

    unlinkSync(file)
    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as { items: LibraryItem[] }
    expect(list.items[0].missing).toBe(false)

    const result = (await harness.invoke(IPC_CHANNELS.libraryDragOut, [item.id])) as { ok: boolean }
    expect(result.ok).toBe(true)
    expect(harness.startDragCalls[0].file).toBe(copied)
  })

  it('serves thumbnails through mistdock:// only for the app origin and known ids', async () => {
    const harness = createHarness()
    const file = makeFile('thumb-target.png')
    const item = await addPath(harness, file)
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [item.id])
    await waitForItemUpdate(harness, item.id, (entry) => entry.thumbState === 'ready')

    const handler = protocolHandler()
    const thumbUrl = `mistdock://thumb/${item.id}?v=1`
    const call = async (url: string, initiatorOrigin?: string): Promise<Response> =>
      Promise.resolve(handler({ url, initiatorOrigin }) as Response | Promise<Response>)

    const forbidden = await call(thumbUrl)
    expect(forbidden.status).toBe(403)
    expect((await call(thumbUrl, 'https://evil.example')).status).toBe(403)
    expect((await call(thumbUrl, 'http://localhost:5173')).status).toBe(403)

    const ok = await call(thumbUrl, 'file://')
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('image/jpeg')
    expect(ok.headers.get('cache-control')).toContain('immutable')
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff')
    const body = new Uint8Array(await ok.arrayBuffer())
    expect(Array.from(body.slice(0, 2))).toEqual([0xff, 0xd8])

    expect((await call('mistdock://thumb/not-a-uuid', 'file://')).status).toBe(404)
    expect((await call('mistdock://thumb/00000000-0000-4000-8000-000000000000', 'file://')).status).toBe(404)
    expect((await call(`mistdock://other/${item.id}`, 'file://')).status).toBe(404)
    expect((await call(`mistdock://thumb/..%2F..%2Fsecret`, 'file://')).status).toBe(404)
  })

  it('reports an unavailable library instead of throwing', async () => {
    const blockedPath = path.join(tmpRoot, 'blocked')
    writeFileSync(blockedPath, 'this is a file, not a directory')
    const harness = createHarness({ libraryPath: blockedPath })

    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as { items: LibraryItem[]; error: string | null }
    expect(list.items).toEqual([])
    expect(list.error).toContain('收藏库不可用')

    const add = (await harness.invoke(IPC_CHANNELS.libraryAddDropped, [
      { kind: 'path', path: makeFile('a.png') }
    ])) as { added: LibraryItem[]; failed: Array<{ reason: string }> }
    expect(add.added).toEqual([])
    expect(add.failed[0].reason).toContain('收藏库不可用')

    const drag = (await harness.invoke(IPC_CHANNELS.libraryDragOut, ['x'])) as { ok: boolean; error?: string }
    expect(drag.ok).toBe(false)
    expect(drag.error).toContain('收藏库不可用')
  })
})

async function addFolder(
  harness: Harness,
  parentId: string | null,
  name?: string
): Promise<LibraryFolder> {
  const result = (await harness.invoke(IPC_CHANNELS.libraryCreateFolder, parentId, name)) as {
    ok: boolean
    folder?: LibraryFolder
    error?: string
  }
  expect(result.ok, result.error).toBe(true)
  return result.folder as LibraryFolder
}

describe('LibraryService — folders (phase 3)', () => {
  it('creates, renames and moves nested folders with conflict handling', async () => {
    const harness = createHarness()
    const first = await addFolder(harness, null)
    expect(first.name).toBe('新建文件夹')
    expect(first.parentId).toBeNull()
    const second = await addFolder(harness, null)
    expect(second.name).toBe('新建文件夹 (2)')
    const design = await addFolder(harness, null, ' 设计 / 灵感 ')
    expect(design.name).toBe('设计 灵感')
    const child = await addFolder(harness, design.id, '海报')
    expect(child.parentId).toBe(design.id)

    expect(await harness.invoke(IPC_CHANNELS.libraryCreateFolder, 'ghost', 'x')).toEqual({
      ok: false,
      error: '父文件夹不存在'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryCreateFolder, null, '  ')).toEqual({
      ok: false,
      error: '文件夹名称不能为空或包含非法字符'
    })

    // Same name is a no-op; a colliding rename gets an automatic suffix.
    const same = (await harness.invoke(IPC_CHANNELS.libraryRenameFolder, first.id, '新建文件夹')) as {
      ok: true
      folder: LibraryFolder
    }
    expect(same.folder.name).toBe('新建文件夹')
    const conflict = (await harness.invoke(IPC_CHANNELS.libraryRenameFolder, design.id, '新建文件夹')) as {
      ok: boolean
      folder?: LibraryFolder
    }
    expect(conflict.ok).toBe(true)
    expect(conflict.folder?.name).toBe('新建文件夹 (3)')
    // Changing only the case of its own name is allowed without a suffix.
    const renamed = (await harness.invoke(IPC_CHANNELS.libraryRenameFolder, second.id, 'Brand')) as {
      ok: true
      folder: LibraryFolder
    }
    expect(renamed.folder.name).toBe('Brand')
    const roundTrip = (await harness.invoke(IPC_CHANNELS.libraryRenameFolder, second.id, 'BRAND')) as {
      ok: boolean
      folder?: LibraryFolder
    }
    expect(roundTrip.folder?.name).toBe('BRAND')
    expect(await harness.invoke(IPC_CHANNELS.libraryRenameFolder, design.id, '  ')).toEqual({
      ok: false,
      error: '文件夹名称不能为空或包含非法字符'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryRenameFolder, 'ghost', 'x')).toEqual({
      ok: false,
      error: '文件夹不存在或已被删除'
    })

    // Moving folders: to the root (name clash auto-suffix), into a descendant is refused.
    const posterRoot = await addFolder(harness, null, '海报')
    const toRoot = (await harness.invoke(IPC_CHANNELS.libraryMoveFolder, child.id, null)) as {
      ok: boolean
      folder?: LibraryFolder
    }
    expect(toRoot.ok).toBe(true)
    expect(toRoot.folder).toMatchObject({ parentId: null, name: '海报 (2)' })
    expect(await harness.invoke(IPC_CHANNELS.libraryMoveFolder, design.id, design.id)).toEqual({
      ok: false,
      error: '不能把文件夹移动到它自己里面'
    })
    const inner = await addFolder(harness, design.id, '内层')
    expect(await harness.invoke(IPC_CHANNELS.libraryMoveFolder, design.id, inner.id)).toEqual({
      ok: false,
      error: '不能把文件夹移动到它的子文件夹中'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryMoveFolder, design.id, 'ghost')).toEqual({
      ok: false,
      error: '目标文件夹不存在'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryMoveFolder, 'ghost', null)).toEqual({
      ok: false,
      error: '文件夹不存在或已被删除'
    })
    // Moving to the same parent with the same name is a no-op.
    const noop = (await harness.invoke(IPC_CHANNELS.libraryMoveFolder, posterRoot.id, null)) as {
      ok: boolean
      folder?: LibraryFolder
    }
    expect(noop.ok).toBe(true)
    expect(noop.folder?.name).toBe('海报')

    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(list.error).toBeNull()
    expect(list.folders.map((folder) => folder.id).sort()).toEqual(
      [first.id, second.id, design.id, child.id, posterRoot.id, inner.id].sort()
    )
    expect(list.folders.find((folder) => folder.id === inner.id)?.parentId).toBe(design.id)
    const changed = harness.sent.filter((entry) => entry.channel === IPC_CHANNELS.libraryChanged)
    expect(changed.length).toBeGreaterThan(0)
    expect((changed.at(-1)!.payload as LibraryListPayload).folders).toHaveLength(6)
  })

  it('deletes a folder tree with its items and library-owned files but keeps originals', async () => {
    const harness = createHarness()
    const refFile = makeFile('folder-ref.png')
    const refItem = await addPath(harness, refFile)
    configStore.update((draft) => {
      draft.storage.mode = 'copy'
    })
    const copyFile = makeFile('folder-copy.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9, 9, 9]))
    const a = await addFolder(harness, null, 'A')
    const b = await addFolder(harness, a.id, 'B')
    const copyResult = (await harness.invoke(
      IPC_CHANNELS.libraryAddDropped,
      [{ kind: 'path', path: copyFile }],
      b.id
    )) as { added: LibraryItem[]; failed: unknown[] }
    expect(copyResult.failed).toEqual([])
    const copyItem = copyResult.added[0]
    expect(copyItem.folderId).toBe(b.id)
    expect((await harness.invoke(IPC_CHANNELS.libraryMoveItems, [refItem.id], a.id)) as { moved: number }).toEqual({
      ok: true,
      moved: 1
    })
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [refItem.id, copyItem.id])
    await waitForItemUpdate(harness, refItem.id, (entry) => entry.thumbState === 'ready')
    await waitForItemUpdate(harness, copyItem.id, (entry) => entry.thumbState === 'ready')

    const other = await addFolder(harness, null, 'Other')
    const rootItem = await addPath(harness, makeFile('folder-root.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 4])))
    await harness.invoke(IPC_CHANNELS.libraryMoveItems, [rootItem.id], other.id)
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [rootItem.id])
    await waitForItemUpdate(harness, rootItem.id, (entry) => entry.thumbState === 'ready')

    const removed = await harness.invoke(IPC_CHANNELS.libraryDeleteFolder, a.id)
    expect(removed).toEqual({ ok: true, removedFolders: 2, removedItems: 2 })
    // Library-owned copies and thumbnails are removed…
    expect(existsSync(path.join(libraryRoot, 'files', copyItem.id))).toBe(false)
    expect(existsSync(path.join(libraryRoot, 'thumbs', `${refItem.id}.jpg`))).toBe(false)
    expect(existsSync(path.join(libraryRoot, 'thumbs', `${copyItem.id}.jpg`))).toBe(false)
    // …but neither the referenced original nor the external source of the copy.
    expect(existsSync(refFile)).toBe(true)
    expect(existsSync(copyFile)).toBe(true)

    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(list.folders.map((folder) => folder.id)).toEqual([other.id])
    expect(list.items.map((item) => item.id)).toEqual([rootItem.id])
    expect(await harness.invoke(IPC_CHANNELS.libraryDeleteFolder, a.id)).toEqual({
      ok: false,
      error: '文件夹不存在或已被删除'
    })

    const leaf = await harness.invoke(IPC_CHANNELS.libraryDeleteFolder, other.id)
    expect(leaf).toEqual({ ok: true, removedFolders: 1, removedItems: 1 })
    expect(existsSync(path.join(libraryRoot, 'thumbs', `${rootItem.id}.jpg`))).toBe(false)
  })

  it('files dropped onto a folder are imported into it and unknown folders fall back to the root', async () => {
    const harness = createHarness()
    const folder = await addFolder(harness, null, '拖入目标')
    const intoFolder = (await harness.invoke(
      IPC_CHANNELS.libraryAddDropped,
      [{ kind: 'path', path: makeFile('into-folder.png') }],
      folder.id
    )) as { added: LibraryItem[] }
    expect(intoFolder.added[0].folderId).toBe(folder.id)
    const fallback = (await harness.invoke(
      IPC_CHANNELS.libraryAddDropped,
      [{ kind: 'path', path: makeFile('root-fallback.png') }],
      'ghost-folder'
    )) as { added: LibraryItem[] }
    expect(fallback.added[0].folderId).toBeNull()
    const web = (await harness.invoke(
      IPC_CHANNELS.libraryAddDropped,
      [{ kind: 'bytes', name: 'web.png', mime: 'image/png', bytes: PNG_BYTES }],
      folder.id
    )) as { added: LibraryItem[] }
    expect(web.added[0]).toMatchObject({ folderId: folder.id, storage: 'fetched', source: 'web' })
  })
})

describe('LibraryService — item operations (phase 3)', () => {
  it('renames items: display-only for references, stored file rename for copies, auto-suffix on conflicts', async () => {
    const harness = createHarness()
    const f1 = makeFile('first.png')
    const f2 = makeFile('second.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 1, 1]))
    const a = await addPath(harness, f1)
    const b = await addPath(harness, f2)

    const renamed = (await harness.invoke(IPC_CHANNELS.libraryRenameItem, a.id, '封面 <主视觉>.png')) as {
      ok: true
      item: LibraryItem
    }
    expect(renamed.item.name).toBe('封面 _主视觉_.png')
    expect(existsSync(f1)).toBe(true)
    expect(Array.from(readFileSync(f1))).toEqual(Array.from(PNG_BYTES))

    const conflict = (await harness.invoke(IPC_CHANNELS.libraryRenameItem, b.id, '封面 _主视觉_.png')) as {
      ok: boolean
      item?: LibraryItem
    }
    expect(conflict.ok).toBe(true)
    expect(conflict.item?.name).toBe('封面 _主视觉_ (2).png')

    expect(await harness.invoke(IPC_CHANNELS.libraryRenameItem, a.id, '   ')).toEqual({
      ok: false,
      error: '名称不能为空或包含非法字符'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryRenameItem, a.id, '...')).toEqual({
      ok: false,
      error: '名称不能为空或包含非法字符'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryRenameItem, 'ghost', 'x.png')).toEqual({
      ok: false,
      error: '收藏项不存在或已被移除'
    })
    // Unchanged name is a no-op; a new extension re-classifies the item.
    expect(((await harness.invoke(IPC_CHANNELS.libraryRenameItem, a.id, '封面 _主视觉_.png')) as { ok: boolean }).ok).toBe(true)
    const asText = (await harness.invoke(IPC_CHANNELS.libraryRenameItem, a.id, '封面笔记.txt')) as {
      ok: true
      item: LibraryItem
    }
    expect(asText.item).toMatchObject({ name: '封面笔记.txt', ext: 'txt', kind: 'document', mime: 'text/plain' })

    // Copy-mode item: the file inside the library is renamed with it.
    configStore.update((draft) => {
      draft.storage.mode = 'copy'
    })
    const src = makeFile('原稿.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 7, 7, 7]))
    const stored = await addPath(harness, src)
    const oldAbs = path.join(libraryRoot, 'files', stored.id, '原稿.png')
    expect(existsSync(oldAbs)).toBe(true)
    const moved = (await harness.invoke(IPC_CHANNELS.libraryRenameItem, stored.id, '新稿:终版.png')) as {
      ok: true
      item: LibraryItem
    }
    expect(moved.item.name).toBe('新稿_终版.png')
    expect(existsSync(oldAbs)).toBe(false)
    const newAbs = path.join(libraryRoot, 'files', stored.id, '新稿_终版.png')
    expect(existsSync(newAbs)).toBe(true)
    expect(Array.from(readFileSync(newAbs))).toEqual([0x89, 0x50, 0x4e, 0x47, 7, 7, 7])
    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(list.items.find((item) => item.id === stored.id)?.missing).toBe(false)
  })

  it('deletes by index only by default and moves original files to the recycle bin on permanent delete', async () => {
    const harness = createHarness()
    const refFile = makeFile('ref-del.png')
    const refItem = await addPath(harness, refFile)
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [refItem.id])
    await waitForItemUpdate(harness, refItem.id, (entry) => entry.thumbState === 'ready')
    configStore.update((draft) => {
      draft.storage.mode = 'copy'
    })
    const copyFile = makeFile('copy-del.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 5, 5]))
    const copyItem = await addPath(harness, copyFile)
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [copyItem.id])
    await waitForItemUpdate(harness, copyItem.id, (entry) => entry.thumbState === 'ready')

    // Default delete of a stored copy removes the library copy, never the external original.
    const delCopy = (await harness.invoke(IPC_CHANNELS.libraryDeleteItems, [copyItem.id, 'ghost'], {})) as DeleteItemsResult
    expect(delCopy).toEqual({ ok: true, deleted: 1, failed: [] })
    expect(existsSync(path.join(libraryRoot, 'files', copyItem.id))).toBe(false)
    expect(existsSync(path.join(libraryRoot, 'thumbs', `${copyItem.id}.jpg`))).toBe(false)
    expect(existsSync(copyFile)).toBe(true)
    expect(mocks.shell.trashItem).not.toHaveBeenCalled()

    // Default delete of a referenced item removes only the index and thumbnail.
    const delRef = (await harness.invoke(IPC_CHANNELS.libraryDeleteItems, [refItem.id])) as DeleteItemsResult
    expect(delRef).toEqual({ ok: true, deleted: 1, failed: [] })
    expect(existsSync(refFile)).toBe(true)
    expect(existsSync(path.join(libraryRoot, 'thumbs', `${refItem.id}.jpg`))).toBe(false)

    expect(await harness.invoke(IPC_CHANNELS.libraryDeleteItems, ['nope'])).toEqual({
      ok: true,
      deleted: 0,
      failed: []
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryDeleteItems, [])).toEqual({
      ok: false,
      deleted: 0,
      failed: [],
      error: '没有选择要删除的项目'
    })

    // Permanent delete fails cleanly when the original cannot be trashed: row kept.
    configStore.update((draft) => {
      draft.storage.mode = 'reference'
    })
    const ref2File = makeFile('ref-perm.png')
    const ref2 = await addPath(harness, ref2File)
    mocks.shell.trashItem.mockRejectedValueOnce(new Error('denied'))
    const failed = (await harness.invoke(IPC_CHANNELS.libraryDeleteItems, [ref2.id], { permanent: true })) as DeleteItemsResult
    expect(failed.ok).toBe(false)
    expect(failed.deleted).toBe(0)
    expect(failed.failed[0]).toMatchObject({ id: ref2.id, name: 'ref-perm.png' })
    expect(failed.failed[0].reason).toContain('无法移入回收站')
    expect(mocks.shell.trashItem).toHaveBeenCalledWith(ref2File)
    let list = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(list.items.map((item) => item.id)).toContain(ref2.id)

    // Mixed permanent delete: only reference originals go to the Recycle Bin.
    configStore.update((draft) => {
      draft.storage.mode = 'copy'
    })
    const copy2File = makeFile('copy2.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 6, 6]))
    const copy2 = await addPath(harness, copy2File)
    mocks.shell.trashItem.mockClear()
    const mixed = (await harness.invoke(IPC_CHANNELS.libraryDeleteItems, [ref2.id, copy2.id], {
      permanent: true
    })) as DeleteItemsResult
    expect(mixed).toEqual({ ok: true, deleted: 2, failed: [] })
    expect(mocks.shell.trashItem).toHaveBeenCalledTimes(1)
    expect(mocks.shell.trashItem).toHaveBeenCalledWith(ref2File)
    expect(existsSync(copy2File)).toBe(true)
    expect(existsSync(path.join(libraryRoot, 'files', copy2.id))).toBe(false)
    list = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(list.items).toEqual([])
  })

  it('moves items between folders and copies them with fresh ids, names and stored files', async () => {
    const harness = createHarness()
    const dest = await addFolder(harness, null, '目标')
    const refFile = makeFile('ref-move.png')
    const refItem = await addPath(harness, refFile)
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [refItem.id])
    await waitForItemUpdate(harness, refItem.id, (entry) => entry.thumbState === 'ready')

    expect(await harness.invoke(IPC_CHANNELS.libraryMoveItems, [refItem.id, 'ghost'], dest.id)).toEqual({
      ok: true,
      moved: 1
    })
    let list = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(list.items.find((item) => item.id === refItem.id)?.folderId).toBe(dest.id)
    expect(await harness.invoke(IPC_CHANNELS.libraryMoveItems, [refItem.id], dest.id)).toEqual({
      ok: true,
      moved: 0
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryMoveItems, [refItem.id], 'ghost')).toEqual({
      ok: false,
      error: '目标文件夹不存在'
    })

    // Copy a referenced item into the same folder: new entry, suffixed name, copied thumbnail.
    const copied = (await harness.invoke(IPC_CHANNELS.libraryCopyItems, [refItem.id], dest.id)) as CopyItemsResult
    expect(copied).toMatchObject({ ok: true, failed: [] })
    const copy = copied.items[0]
    expect(copy.id).not.toBe(refItem.id)
    expect(copy).toMatchObject({
      name: 'ref-move (2).png',
      folderId: dest.id,
      storage: 'reference',
      thumbState: 'ready',
      missing: false
    })
    expect(copy.createdAt).toBeGreaterThan(refItem.createdAt)
    expect(copy.thumbUrl).toContain(copy.id)
    expect(existsSync(path.join(libraryRoot, 'thumbs', `${copy.id}.jpg`))).toBe(true)

    // Copy a stored (copy-mode) item: its file is duplicated under the new id.
    configStore.update((draft) => {
      draft.storage.mode = 'copy'
    })
    const stored = await addPath(harness, makeFile('design.txt', 'stored content'))
    const firstCopy = (await harness.invoke(IPC_CHANNELS.libraryCopyItems, [stored.id], dest.id)) as CopyItemsResult
    expect(firstCopy.items[0]).toMatchObject({ name: 'design.txt', folderId: dest.id, storage: 'copy' })
    const firstCopyPath = path.join(libraryRoot, 'files', firstCopy.items[0].id, 'design.txt')
    expect(readFileSync(firstCopyPath, 'utf8')).toBe('stored content')
    const secondCopy = (await harness.invoke(IPC_CHANNELS.libraryCopyItems, [stored.id], dest.id)) as CopyItemsResult
    expect(secondCopy.items[0]).toMatchObject({ name: 'design (2).txt', folderId: dest.id, storage: 'copy' })
    expect(readFileSync(path.join(libraryRoot, 'files', secondCopy.items[0].id, 'design (2).txt'), 'utf8')).toBe(
      'stored content'
    )
    expect(readFileSync(path.join(libraryRoot, 'files', stored.id, 'design.txt'), 'utf8')).toBe('stored content')

    expect(await harness.invoke(IPC_CHANNELS.libraryCopyItems, [refItem.id], 'ghost')).toMatchObject({
      ok: false,
      items: [],
      failed: [],
      error: '目标文件夹不存在'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryCopyItems, [], null)).toMatchObject({
      ok: false,
      error: '没有选择要复制的项目'
    })
    // A stored copy whose file vanished cannot be duplicated.
    rmSync(path.join(libraryRoot, 'files', stored.id), { recursive: true, force: true })
    const missing = (await harness.invoke(IPC_CHANNELS.libraryCopyItems, [stored.id], null)) as CopyItemsResult
    expect(missing.ok).toBe(false)
    expect(missing.items).toEqual([])
    expect(missing.failed[0]).toMatchObject({ name: 'design.txt', reason: '库内文件缺失，无法复制' })

    list = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(list.items.filter((item) => item.folderId === dest.id)).toHaveLength(4)
  })

  it('opens, reveals and copies item paths, and serves image previews through mistdock://item', async () => {
    const harness = createHarness()
    const imgFile = makeFile('preview.png')
    const img = await addPath(harness, imgFile)
    const txtFile = makeFile('notes.txt', 'hello')
    const txt = await addPath(harness, txtFile)

    expect(await harness.invoke(IPC_CHANNELS.libraryCopyItemPath, img.id)).toEqual({
      ok: true,
      path: path.resolve(imgFile)
    })
    expect(mocks.clipboard.writeText).toHaveBeenCalledWith(path.resolve(imgFile))
    expect(await harness.invoke(IPC_CHANNELS.libraryRevealItem, img.id)).toEqual({ ok: true })
    expect(mocks.shell.showItemInFolder).toHaveBeenCalledWith(path.resolve(imgFile))
    expect(await harness.invoke(IPC_CHANNELS.libraryOpenItem, img.id)).toEqual({ ok: true })
    expect(mocks.shell.openPath).toHaveBeenCalledWith(path.resolve(imgFile))
    mocks.shell.openPath.mockResolvedValueOnce('没有关联的应用')
    expect(await harness.invoke(IPC_CHANNELS.libraryOpenItem, txt.id)).toEqual({
      ok: false,
      error: '无法打开：没有关联的应用'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryOpenItem, 'ghost')).toEqual({
      ok: false,
      error: '收藏项不存在或已被移除'
    })
    expect(await harness.invoke(IPC_CHANNELS.libraryRevealItem, 42)).toMatchObject({ ok: false })
    expect(await harness.invoke(IPC_CHANNELS.libraryCopyItemPath, 'ghost')).toMatchObject({ ok: false })

    unlinkSync(imgFile)
    const openedMissing = (await harness.invoke(IPC_CHANNELS.libraryOpenItem, img.id)) as { ok: boolean; error?: string }
    expect(openedMissing.ok).toBe(false)
    expect(openedMissing.error).toContain('preview.png')
    expect(await harness.invoke(IPC_CHANNELS.libraryRevealItem, img.id)).toMatchObject({ ok: false })
    // Copying the path still works while the file is missing.
    expect(await harness.invoke(IPC_CHANNELS.libraryCopyItemPath, img.id)).toEqual({
      ok: true,
      path: path.resolve(imgFile)
    })
    writeFileSync(imgFile, PNG_BYTES)

    const handler = protocolHandler()
    const call = async (url: string, initiatorOrigin?: string): Promise<Response> =>
      Promise.resolve(handler({ url, initiatorOrigin }) as Response | Promise<Response>)

    expect((await call(`mistdock://item/${img.id}?v=1`)).status).toBe(403)
    expect((await call(`mistdock://item/${img.id}?v=1`, 'https://evil.example')).status).toBe(403)
    const ok = await call(`mistdock://item/${img.id}?v=1`, 'file://')
    expect(ok.status).toBe(200)
    expect(ok.headers.get('content-type')).toBe('image/png')
    expect(ok.headers.get('cache-control')).toBe('no-cache')
    expect(ok.headers.get('x-content-type-options')).toBe('nosniff')
    expect(mocks.net.fetch).toHaveBeenCalledTimes(1)
    expect(String(mocks.net.fetch.mock.calls[0][0])).toMatch(/^file:\/\/\/.*preview\.png$/i)
    // Non-image items are refused (415) and unknown ids are 404.
    expect((await call(`mistdock://item/${txt.id}`, 'file://')).status).toBe(415)
    expect((await call('mistdock://item/00000000-0000-4000-8000-000000000000', 'file://')).status).toBe(404)
    expect((await call('mistdock://item/not-a-uuid', 'file://')).status).toBe(404)
    unlinkSync(imgFile)
    expect((await call(`mistdock://item/${img.id}?v=1`, 'file://')).status).toBe(404)
  })
})

describe('LibraryService — library migration (phase 3)', () => {
  it('copies database, files and thumbnails to a new folder, verifies, switches and keeps the old one', async () => {
    const statusChanged = vi.fn()
    const harness = createHarness({ onStatusChanged: statusChanged })
    const folder = await addFolder(harness, null, '灵感')
    const nested = await addFolder(harness, folder.id, '海报')
    configStore.update((draft) => {
      draft.storage.mode = 'copy'
    })
    const external = makeFile('海报 01.png')
    const added = await addPath(harness, external)
    await harness.invoke(IPC_CHANNELS.libraryMoveItems, [added.id], nested.id)
    const webResult = (await harness.invoke(
      IPC_CHANNELS.libraryAddDropped,
      [{ kind: 'bytes', name: 'web.png', mime: 'image/png', bytes: PNG_BYTES }],
      folder.id
    )) as { added: LibraryItem[] }
    const web = webResult.added[0]
    harness.emit(IPC_CHANNELS.libraryRequestThumbs, [added.id, web.id])
    await waitForItemUpdate(harness, added.id, (entry) => entry.thumbState === 'ready')
    await waitForItemUpdate(harness, web.id, (entry) => entry.thumbState === 'ready')
    const before = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload

    const targetDir = path.join(tmpRoot, 'moved-library')
    const result = (await harness.invoke(IPC_CHANNELS.libraryMigrate, targetDir)) as {
      ok: boolean
      libraryPath?: string
      copiedFiles?: number
      error?: string
    }
    expect(result).toMatchObject({ ok: true, libraryPath: targetDir })
    // library.db + 2 stored files + 2 thumbnails
    expect(result.copiedFiles).toBe(5)
    expect(configStore.get().storage.libraryPath).toBe(targetDir)
    expect(statusChanged).toHaveBeenCalled()

    const after = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(after.error).toBeNull()
    expect(after.items).toEqual(before.items)
    expect(after.folders).toEqual(before.folders)
    // New location contains everything…
    expect(existsSync(path.join(targetDir, 'library.db'))).toBe(true)
    expect(existsSync(path.join(targetDir, 'files', added.id, '海报 01.png'))).toBe(true)
    expect(existsSync(path.join(targetDir, 'files', web.id, 'web.png'))).toBe(true)
    expect(existsSync(path.join(targetDir, 'thumbs', `${added.id}.jpg`))).toBe(true)
    expect(existsSync(path.join(targetDir, 'tmp'))).toBe(true)
    // …while the old location is left untouched for the user to delete.
    expect(existsSync(path.join(libraryRoot, 'library.db'))).toBe(true)
    expect(existsSync(path.join(libraryRoot, 'files', added.id, '海报 01.png'))).toBe(true)

    // The migrated library is fully live: stored copies no longer depend on the source.
    unlinkSync(external)
    const refreshed = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(refreshed.items.find((item) => item.id === added.id)?.missing).toBe(false)
    // New imports land in the new location, not the old one.
    const third = await addPath(harness, makeFile('第三张.png', new Uint8Array([0x89, 0x50, 0x4e, 0x47, 3, 3])))
    expect(existsSync(path.join(targetDir, 'files', third.id, '第三张.png'))).toBe(true)
    expect(existsSync(path.join(libraryRoot, 'files', third.id))).toBe(false)
    // Thumbnails are still served.
    const handler = protocolHandler()
    const response = await Promise.resolve(
      handler({ url: `mistdock://thumb/${added.id}?v=1`, initiatorOrigin: 'file://' }) as Response | Promise<Response>
    )
    expect(response.status).toBe(200)
    // A second migration moves on from the new location.
    const thirdTarget = path.join(tmpRoot, 'moved-again')
    const again = (await harness.invoke(IPC_CHANNELS.libraryMigrate, thirdTarget)) as { ok: boolean; libraryPath?: string }
    expect(again).toMatchObject({ ok: true, libraryPath: thirdTarget })
    expect(configStore.get().storage.libraryPath).toBe(thirdTarget)
    expect(existsSync(path.join(thirdTarget, 'files', third.id, '第三张.png'))).toBe(true)
  })

  it('refuses unsafe or non-empty targets and keeps the library open', async () => {
    const harness = createHarness()
    const file = makeFile('keep.png')
    const item = await addPath(harness, file)
    const invoke = (target?: string): Promise<unknown> => harness.invoke(IPC_CHANNELS.libraryMigrate, target)

    expect(await invoke(libraryRoot)).toEqual({ ok: false, error: '新位置与当前收藏库相同' })
    expect(await invoke(path.join(libraryRoot, 'sub'))).toEqual({
      ok: false,
      error: '不能迁移到当前收藏库内部的目录'
    })
    expect(await invoke(libraryRoot.toUpperCase())).toEqual({ ok: false, error: '新位置与当前收藏库相同' })

    const nonEmpty = path.join(tmpRoot, 'non-empty')
    mkdirSync(nonEmpty, { recursive: true })
    writeFileSync(path.join(nonEmpty, 'note.txt'), 'x')
    expect(await invoke(nonEmpty)).toEqual({
      ok: false,
      error: '目标文件夹不是空的，请选择空文件夹或新建一个文件夹'
    })

    const fileTarget = path.join(tmpRoot, 'not-a-dir.txt')
    writeFileSync(fileTarget, 'x')
    expect(await invoke(fileTarget)).toEqual({ ok: false, error: '目标路径不是文件夹' })
    const underFile = (await invoke(path.join(fileTarget, 'child'))) as { ok: boolean; error?: string }
    expect(underFile.ok).toBe(false)
    expect(underFile.error).toContain('无法创建目标文件夹')

    // No target: the native folder picker decides; cancelling changes nothing.
    const canceled = await invoke()
    expect(canceled).toEqual({ ok: false, canceled: true })
    expect(mocks.dialog.showOpenDialog).toHaveBeenCalledTimes(1)

    expect(configStore.get().storage.libraryPath).toBe(libraryRoot)
    const list = (await harness.invoke(IPC_CHANNELS.libraryList)) as LibraryListPayload
    expect(list.error).toBeNull()
    expect(list.items.map((entry) => entry.id)).toEqual([item.id])
    expect(mocks.dialog.showOpenDialog).toHaveBeenCalledTimes(1)
  })

  it('migrates to the folder chosen in the picker and reports progress-safe status', async () => {
    const statusChanged = vi.fn()
    const harness = createHarness({ onStatusChanged: statusChanged })
    await addPath(harness, makeFile('pick.png'))
    const picked = path.join(tmpRoot, 'picked-library')
    mocks.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [picked] })
    const result = (await harness.invoke(IPC_CHANNELS.libraryMigrate)) as { ok: boolean; libraryPath?: string }
    expect(result).toMatchObject({ ok: true, libraryPath: picked })
    expect(mocks.dialog.showOpenDialog).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ properties: ['openDirectory', 'createDirectory'] })
    )
    expect(statusChanged).toHaveBeenCalledTimes(1)
    expect(harness.service.getStatus()).toEqual({ path: picked, available: true, error: null })
    expect(harness.service.isMigrating()).toBe(false)
  })
})
