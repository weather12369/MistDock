import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { MistDockApi, RendererLogLevel } from '@shared/api'
import { IPC_CHANNELS } from '@shared/constants'
import type { DiscFlipPayload, DiscStatePayload } from '@shared/disc'
import type {
  BackdropInfo,
  CursorPosition,
  ResizeDirection,
  SettingsPatch,
  SettingsSnapshot,
  SettingsUpdateResult,
  ShowPayload,
  WindowStatePayload
} from '@shared/types'
import type {
  AddDroppedResult,
  CopyItemsResult,
  DeleteFolderResult,
  DeleteItemsResult,
  DragOutResult,
  DropEntry,
  FolderMutationResult,
  ItemMutationResult,
  LibraryItemUpdatedPayload,
  LibraryListPayload,
  MigrateLibraryResult,
  MoveItemsResult,
  PathResult,
  SimpleResult
} from '@shared/library'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: IpcRendererEvent, payload: T): void => callback(payload)
  ipcRenderer.on(channel, listener)
  return () => {
    ipcRenderer.removeListener(channel, listener)
  }
}

const api: MistDockApi = {
  app: {
    getInfo: () => ipcRenderer.invoke(IPC_CHANNELS.appGetInfo),
    log: (level: RendererLogLevel, message: string) => {
      ipcRenderer.send(IPC_CHANNELS.rendererLog, level, message)
    }
  },
  window: {
    ready: () => ipcRenderer.send(IPC_CHANNELS.windowReady),
    requestHide: (reason) => ipcRenderer.send(IPC_CHANNELS.windowRequestHide, reason),
    togglePin: () => ipcRenderer.invoke(IPC_CHANNELS.windowTogglePin) as Promise<boolean>,
    resizeStart: (direction: ResizeDirection) =>
      ipcRenderer.send(IPC_CHANNELS.windowResizeStart, direction),
    resizeEnd: () => ipcRenderer.send(IPC_CHANNELS.windowResizeEnd),
    closeComplete: () => ipcRenderer.send(IPC_CHANNELS.windowCloseComplete),
    setIgnoreMouse: (ignore: boolean) =>
      ipcRenderer.send(IPC_CHANNELS.windowSetIgnoreMouse, ignore),
    getBackdropInfo: () => ipcRenderer.invoke(IPC_CHANNELS.windowBackdropInfo) as Promise<BackdropInfo | null>,
    onBackdropChanged: (callback: (info: BackdropInfo) => void) =>
      subscribe<BackdropInfo>(IPC_CHANNELS.windowBackdropChanged, callback),
    onCursor: (callback: (point: CursorPosition) => void) =>
      subscribe<CursorPosition>(IPC_CHANNELS.windowCursor, callback),
    onShow: (callback: (payload: ShowPayload) => void) =>
      subscribe<ShowPayload>(IPC_CHANNELS.uiShow, callback),
    onHide: (callback: () => void) => subscribe<void>(IPC_CHANNELS.uiHide, callback),
    onCancelHide: (callback: () => void) =>
      subscribe<void>(IPC_CHANNELS.uiCancelHide, callback),
    onState: (callback: (state: WindowStatePayload) => void) =>
      subscribe<WindowStatePayload>(IPC_CHANNELS.windowState, callback)
  },
  library: {
    list: () => ipcRenderer.invoke(IPC_CHANNELS.libraryList) as Promise<LibraryListPayload>,
    addDropped: (entries: DropEntry[], folderId?: string | null) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryAddDropped, entries, folderId ?? null) as Promise<AddDroppedResult>,
    dragOut: (ids: string[]) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryDragOut, ids) as Promise<DragOutResult>,
    setDragIn: (active: boolean) => ipcRenderer.send(IPC_CHANNELS.librarySetDragIn, active),
    setInternalDrag: (active: boolean) =>
      ipcRenderer.send(IPC_CHANNELS.librarySetInternalDrag, active),
    dropSkipped: () => ipcRenderer.send(IPC_CHANNELS.libraryDropSkipped),
    requestThumbs: (ids: string[]) => ipcRenderer.send(IPC_CHANNELS.libraryRequestThumbs, ids),
    getPathForFile: (file: File): string => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    },
    createFolder: (parentId: string | null, name?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryCreateFolder, parentId, name) as Promise<FolderMutationResult>,
    renameFolder: (id: string, name: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryRenameFolder, id, name) as Promise<FolderMutationResult>,
    deleteFolder: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryDeleteFolder, id) as Promise<DeleteFolderResult>,
    renameItem: (id: string, name: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryRenameItem, id, name) as Promise<ItemMutationResult>,
    deleteItems: (ids: string[], options?: { permanent?: boolean }) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryDeleteItems, ids, options ?? {}) as Promise<DeleteItemsResult>,
    moveItems: (ids: string[], targetFolderId: string | null) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryMoveItems, ids, targetFolderId) as Promise<MoveItemsResult>,
    moveFolder: (id: string, targetParentId: string | null) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryMoveFolder, id, targetParentId) as Promise<FolderMutationResult>,
    copyItems: (ids: string[], targetFolderId: string | null) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryCopyItems, ids, targetFolderId) as Promise<CopyItemsResult>,
    openItem: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryOpenItem, id) as Promise<SimpleResult>,
    revealItem: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryRevealItem, id) as Promise<SimpleResult>,
    copyItemPath: (id: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryCopyItemPath, id) as Promise<PathResult>,
    migrate: (targetDir?: string) =>
      ipcRenderer.invoke(IPC_CHANNELS.libraryMigrate, targetDir) as Promise<MigrateLibraryResult>,
    onChanged: (callback: (payload: LibraryListPayload) => void) =>
      subscribe<LibraryListPayload>(IPC_CHANNELS.libraryChanged, callback),
    onItemUpdated: (callback: (payload: LibraryItemUpdatedPayload) => void) =>
      subscribe<LibraryItemUpdatedPayload>(IPC_CHANNELS.libraryItemUpdated, callback)
  },
  settings: {
    get: () => ipcRenderer.invoke(IPC_CHANNELS.settingsGet) as Promise<SettingsSnapshot | null>,
    update: (patch: SettingsPatch) =>
      ipcRenderer.invoke(IPC_CHANNELS.settingsUpdate, patch) as Promise<SettingsUpdateResult>,
    onChanged: (callback: (snapshot: SettingsSnapshot) => void) =>
      subscribe<SettingsSnapshot>(IPC_CHANNELS.settingsChanged, callback)
  },
  disc: {
    getState: () => ipcRenderer.invoke(IPC_CHANNELS.discGetState) as Promise<DiscStatePayload>,
    addDropped: (entries: DropEntry[], folderId: string | null) =>
      ipcRenderer.invoke(IPC_CHANNELS.discAddDropped, entries, folderId) as Promise<AddDroppedResult | null>,
    dragEntered: (hasFiles: boolean) => ipcRenderer.send(IPC_CHANNELS.discDragEntered, { hasFiles }),
    done: () => ipcRenderer.send(IPC_CHANNELS.discDone),
    log: (level: RendererLogLevel, message: string) => {
      ipcRenderer.send(IPC_CHANNELS.discLog, level, message)
    },
    getPathForFile: (file: File): string => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    },
    onReset: (callback: (payload: DiscStatePayload) => void) =>
      subscribe<DiscStatePayload>(IPC_CHANNELS.discReset, callback),
    onFlip: (callback: (payload: DiscFlipPayload) => void) =>
      subscribe<DiscFlipPayload>(IPC_CHANNELS.discFlip, callback)
  }
}

contextBridge.exposeInMainWorld('mistdock', api)
