import type { DiscFlipPayload, DiscStatePayload } from './disc'
import type {
  AppInfo,
  BackdropInfo,
  CursorPosition,
  ResizeDirection,
  SettingsPatch,
  SettingsSnapshot,
  SettingsUpdateResult,
  ShowPayload,
  WindowStatePayload
} from './types'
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
} from './library'

export type RendererLogLevel = 'info' | 'warn' | 'error'

export interface MistDockApi {
  app: {
    getInfo(): Promise<AppInfo | null>
    log(level: RendererLogLevel, message: string): void
  }
  window: {
    ready(): void
    requestHide(reason: 'esc' | 'close'): void
    togglePin(): Promise<boolean>
    resizeStart(direction: ResizeDirection): void
    resizeEnd(): void
    closeComplete(): void
    setIgnoreMouse(ignore: boolean): void
    /** Placement data for the live backdrop capture (backdrop-glass mode). */
    getBackdropInfo(): Promise<BackdropInfo | null>
    onBackdropChanged(callback: (info: BackdropInfo) => void): () => void
    /** Cursor position in screen DIP, streamed while the panel is visible. */
    onCursor(callback: (point: CursorPosition) => void): () => void
    onShow(callback: (payload: ShowPayload) => void): () => void
    onHide(callback: () => void): () => void
    onCancelHide(callback: () => void): () => void
    onState(callback: (state: WindowStatePayload) => void): () => void
  }
  library: {
    list(): Promise<LibraryListPayload>
    /** `folderId` files the dropped items directly into that folder (null = root). */
    addDropped(entries: DropEntry[], folderId?: string | null): Promise<AddDroppedResult>
    dragOut(ids: string[]): Promise<DragOutResult>
    /** Keeps the panel visible while an external drag hovers over it. */
    setDragIn(active: boolean): void
    /** Keeps the panel visible while a card is dragged inside the panel. */
    setInternalDrag(active: boolean): void
    /** The drop contained nothing collectable: show the reason for the post-drop grace period. */
    dropSkipped(): void
    /** Asks the main process to generate thumbnails for items that became visible. */
    requestThumbs(ids: string[]): void
    /** Resolves the on-disk path of a File dropped from the OS ('' for virtual files). */
    getPathForFile(file: File): string
    createFolder(parentId: string | null, name?: string): Promise<FolderMutationResult>
    renameFolder(id: string, name: string): Promise<FolderMutationResult>
    deleteFolder(id: string): Promise<DeleteFolderResult>
    renameItem(id: string, name: string): Promise<ItemMutationResult>
    deleteItems(ids: string[], options?: { permanent?: boolean }): Promise<DeleteItemsResult>
    moveItems(ids: string[], targetFolderId: string | null): Promise<MoveItemsResult>
    /** Re-parents a folder (null = library root). */
    moveFolder(id: string, targetParentId: string | null): Promise<FolderMutationResult>
    copyItems(ids: string[], targetFolderId: string | null): Promise<CopyItemsResult>
    /** Opens the item with the system default application. */
    openItem(id: string): Promise<SimpleResult>
    /** Shows the item's file in Explorer. */
    revealItem(id: string): Promise<SimpleResult>
    /** Copies the item's absolute path to the clipboard. */
    copyItemPath(id: string): Promise<PathResult>
    /** Copies the whole library to another folder; shows a folder picker when `targetDir` is omitted. */
    migrate(targetDir?: string): Promise<MigrateLibraryResult>
    onChanged(callback: (payload: LibraryListPayload) => void): () => void
    onItemUpdated(callback: (payload: LibraryItemUpdatedPayload) => void): () => void
  }
  settings: {
    get(): Promise<SettingsSnapshot | null>
    update(patch: SettingsPatch): Promise<SettingsUpdateResult>
    onChanged(callback: (snapshot: SettingsSnapshot) => void): () => void
  }
  /** Quick-collect disc overlay (docs/PHASE5.md). Only the disc window uses these. */
  disc: {
    getState(): Promise<DiscStatePayload>
    /** Adds dropped entries into `folderId` (null = root). Resolves null when the gesture was already cancelled. */
    addDropped(entries: DropEntry[], folderId: string | null): Promise<AddDroppedResult | null>
    /** Reports the DOM `dragenter` seen by the overlay; `hasFiles` is false for text/selections. */
    dragEntered(hasFiles: boolean): void
    /** Ends the current gesture (cancelled drop, or the result has been shown long enough). */
    done(): void
    log(level: RendererLogLevel, message: string): void
    /** Resolves the on-disk path of a File dropped from the OS ('' for virtual files). */
    getPathForFile(file: File): string
    onReset(callback: (payload: DiscStatePayload) => void): () => void
    onFlip(callback: (payload: DiscFlipPayload) => void): () => void
  }
}
