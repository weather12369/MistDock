import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AddDroppedResult,
  CopyItemsResult,
  DeleteFolderResult,
  DeleteItemsResult,
  DragOutResult,
  DropEntry,
  FolderMutationResult,
  ItemMutationResult,
  LibraryFolder,
  LibraryItem,
  LibraryListPayload,
  MigrateLibraryResult,
  MoveItemsResult,
  PathResult,
  SimpleResult
} from '@shared/library'

export interface LibraryController {
  folders: LibraryFolder[]
  items: LibraryItem[]
  error: string | null
  loaded: boolean
  refresh: () => Promise<void>
  addDropped: (entries: DropEntry[], folderId?: string | null) => Promise<AddDroppedResult>
  dragOut: (ids: string[]) => Promise<DragOutResult>
  requestThumbs: (ids: string[]) => void
  setInternalDrag: (active: boolean) => void
  createFolder: (parentId: string | null, name?: string) => Promise<FolderMutationResult>
  renameFolder: (id: string, name: string) => Promise<FolderMutationResult>
  deleteFolder: (id: string) => Promise<DeleteFolderResult>
  moveFolder: (id: string, targetParentId: string | null) => Promise<FolderMutationResult>
  renameItem: (id: string, name: string) => Promise<ItemMutationResult>
  deleteItems: (ids: string[], options?: { permanent?: boolean }) => Promise<DeleteItemsResult>
  moveItems: (ids: string[], targetFolderId: string | null) => Promise<MoveItemsResult>
  copyItems: (ids: string[], targetFolderId: string | null) => Promise<CopyItemsResult>
  openItem: (id: string) => Promise<SimpleResult>
  revealItem: (id: string) => Promise<SimpleResult>
  copyItemPath: (id: string) => Promise<PathResult>
  migrate: (targetDir?: string) => Promise<MigrateLibraryResult>
}

const EMPTY_ADD: AddDroppedResult = { added: [], duplicates: [], failed: [] }
const NOT_READY = '窗口尚未就绪'

export function useLibrary(open: boolean): LibraryController {
  const [folders, setFolders] = useState<LibraryFolder[]>([])
  const [items, setItems] = useState<LibraryItem[]>([])
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)

  const applyPayload = useCallback((payload: LibraryListPayload): void => {
    setFolders(payload.folders)
    setItems(payload.items)
    setError(payload.error)
    setLoaded(true)
  }, [])

  const refresh = useCallback(async () => {
    const api = window.mistdock?.library
    if (!api) return
    try {
      applyPayload(await api.list())
    } catch (err) {
      setError('无法读取收藏库')
      setLoaded(true)
      window.mistdock?.app.log('error', `library.list failed: ${String(err)}`)
    }
  }, [applyPayload])

  useEffect(() => {
    const api = window.mistdock?.library
    if (!api) return
    const offChanged = api.onChanged((payload) => applyPayload(payload))
    const offUpdated = api.onItemUpdated(({ item }) => {
      setItems((previous) => {
        let found = false
        const next = previous.map((entry) => {
          if (entry.id !== item.id) return entry
          found = true
          return item
        })
        return found ? next : previous
      })
    })
    void refresh()
    return () => {
      offChanged()
      offUpdated()
    }
  }, [applyPayload, refresh])

  // Re-read on every show so "missing original" badges are fresh.
  useEffect(() => {
    if (open) void refresh()
  }, [open, refresh])

  const addDropped = useCallback(
    async (entries: DropEntry[], folderId?: string | null): Promise<AddDroppedResult> => {
      const api = window.mistdock?.library
      if (!api) return EMPTY_ADD
      return api.addDropped(entries, folderId ?? null)
    },
    []
  )

  const dragOut = useCallback(async (ids: string[]): Promise<DragOutResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.dragOut(ids)
  }, [])

  const thumbRequested = useRef(new Set<string>())
  const requestThumbs = useCallback((ids: string[]) => {
    const api = window.mistdock?.library
    if (!api) return
    const fresh = ids.filter((id) => !thumbRequested.current.has(id))
    if (fresh.length === 0) return
    for (const id of fresh) thumbRequested.current.add(id)
    api.requestThumbs(fresh)
  }, [])

  const setInternalDrag = useCallback((active: boolean) => {
    window.mistdock?.library.setInternalDrag(active)
  }, [])

  const createFolder = useCallback(async (parentId: string | null, name?: string): Promise<FolderMutationResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.createFolder(parentId, name)
  }, [])

  const renameFolder = useCallback(async (id: string, name: string): Promise<FolderMutationResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.renameFolder(id, name)
  }, [])

  const deleteFolder = useCallback(async (id: string): Promise<DeleteFolderResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.deleteFolder(id)
  }, [])

  const moveFolder = useCallback(
    async (id: string, targetParentId: string | null): Promise<FolderMutationResult> => {
      const api = window.mistdock?.library
      if (!api) return { ok: false, error: NOT_READY }
      return api.moveFolder(id, targetParentId)
    },
    []
  )

  const renameItem = useCallback(async (id: string, name: string): Promise<ItemMutationResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.renameItem(id, name)
  }, [])

  const deleteItems = useCallback(
    async (ids: string[], options?: { permanent?: boolean }): Promise<DeleteItemsResult> => {
      const api = window.mistdock?.library
      if (!api) return { ok: false, deleted: 0, failed: [], error: NOT_READY }
      return api.deleteItems(ids, options)
    },
    []
  )

  const moveItems = useCallback(
    async (ids: string[], targetFolderId: string | null): Promise<MoveItemsResult> => {
      const api = window.mistdock?.library
      if (!api) return { ok: false, error: NOT_READY }
      return api.moveItems(ids, targetFolderId)
    },
    []
  )

  const copyItems = useCallback(
    async (ids: string[], targetFolderId: string | null): Promise<CopyItemsResult> => {
      const api = window.mistdock?.library
      if (!api) return { ok: false, items: [], failed: [], error: NOT_READY }
      return api.copyItems(ids, targetFolderId)
    },
    []
  )

  const openItem = useCallback(async (id: string): Promise<SimpleResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.openItem(id)
  }, [])

  const revealItem = useCallback(async (id: string): Promise<SimpleResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.revealItem(id)
  }, [])

  const copyItemPath = useCallback(async (id: string): Promise<PathResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.copyItemPath(id)
  }, [])

  const migrate = useCallback(async (targetDir?: string): Promise<MigrateLibraryResult> => {
    const api = window.mistdock?.library
    if (!api) return { ok: false, error: NOT_READY }
    return api.migrate(targetDir)
  }, [])

  return {
    folders,
    items,
    error,
    loaded,
    refresh,
    addDropped,
    dragOut,
    requestThumbs,
    setInternalDrag,
    createFolder,
    renameFolder,
    deleteFolder,
    moveFolder,
    renameItem,
    deleteItems,
    moveItems,
    copyItems,
    openItem,
    revealItem,
    copyItemPath,
    migrate
  }
}
