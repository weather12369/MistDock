import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type MouseEvent as ReactMouseEvent
} from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  Copy,
  ExternalLink,
  Eye,
  Files,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Library,
  Pencil,
  SearchX,
  Trash2
} from 'lucide-react'
import type {
  DropEntry,
  LibraryFolder,
  LibraryItem
} from '@shared/library'
import type { SettingsPatch } from '@shared/types'
import type { LibraryController } from '../hooks/useLibrary'
import { useExternalDrop } from '../hooks/useExternalDrop'
import type { SettingsController } from '../hooks/useSettings'
import {
  buildEntries,
  buildFolderTree,
  collectSubtreeIds,
  folderBreadcrumb,
  folderPathLabel,
  folderStats,
  type LibraryEntry,
  type LibrarySortMode
} from '../lib/libraryView'
import {
  GRID_GAP,
  GRID_META_HEIGHT,
  GRID_MIN_COLUMN_WIDTH,
  LIST_GAP,
  chunkRows,
  computeGridMetrics,
  computeListMetrics,
  computeVisibleWindow
} from '../lib/virtual'
import { ConfirmDialog } from './ConfirmDialog'
import { ContextMenu, type MenuEntry } from './ContextMenu'
import { DropOverlay } from './DropOverlay'
import { EmptyLibrary } from './EmptyLibrary'
import { FolderCard } from './FolderCard'
import { ItemCard, type LibraryViewMode } from './ItemCard'
import { Lightbox } from './Lightbox'
import { SettingsPanel } from './SettingsPanel'
import { Toast, type ToastState, type ToastTone } from './Toast'
import { Toolbar } from './Toolbar'

// Settings and the lightbox stay in the main bundle on purpose: splitting
// them into lazy chunks saved ~43 kB raw but cost ~250 ms on first open
// (measured), which is not a good trade for a local Electron app.
/** Ghost transform used both for React renders and direct DOM updates during drags. */
function dragGhostTransform(x: number, y: number): string {
  return `translate3d(${x + 14}px, ${y + 14}px, 0) rotate(-1.5deg)`
}

const CONTENT_PADDING_X = 16
const CONTENT_PADDING_TOP = 14
const CONTENT_PADDING_BOTTOM = 16
/** Pointer travel (CSS px) before a press on a card turns into a drag. */
const DRAG_START_DISTANCE_PX = 6
/**
 * Wait for scrolling to settle before asking for thumbnails, so a fast fling
 * through a large library only generates the rows where the viewport stops.
 */
const THUMB_REQUEST_DEBOUNCE_MS = 140

export interface LibraryViewProps {
  library: LibraryController
  viewMode: LibraryViewMode
  hotkeyLabel: string
  holdMode: 'hold' | 'toggle'
  /** True while the hold shortcut's keys are physically down (see main/hotkey.ts). */
  hotkeyHeld: boolean
  /** Transparent shadow margin around the glass panel (0 in region-clipped modes). */
  shadowPadding: number
  thresholdMs: number
  sortMode: LibrarySortMode
  onSortModeChange: (mode: LibrarySortMode) => void
  settingsOpen: boolean
  onCloseSettings: () => void
  settings: SettingsController
  setEscInterceptor: (handler: (() => boolean) | null) => void
  onExternalDragChange: (active: boolean) => void
}

interface RenameState {
  type: 'folder' | 'item'
  id: string
  value: string
}

interface PendingPress {
  kind: 'item' | 'folder'
  id: string
  startX: number
  startY: number
  dragIds: string[]
  label: string
  /** Plain click on one card of a multi-selection collapses to that card. */
  collapseToId: string | null
  /** Ctrl+click on an already-selected card removes it on release, unless a drag starts. */
  toggleOffOnClick: boolean
}

interface ActiveDrag {
  kind: 'item' | 'folder'
  ids: string[]
  folderId: string | null
  label: string
  x: number
  y: number
  overKey: string | null
  effect: 'move' | 'copy'
}

type MenuTarget =
  | { type: 'items'; ids: string[]; primaryId: string }
  | { type: 'folder'; folderId: string }

interface MenuState {
  x: number
  y: number
  target: MenuTarget
  mode: 'main' | 'move' | 'copy'
}

type ConfirmState =
  | { kind: 'delete-items'; ids: string[]; names: string[]; nonReferenceCount: number }
  | { kind: 'permanent-items'; ids: string[]; referenceNames: string[] }
  | { kind: 'delete-folder'; folderId: string; folderName: string; subtreeFolders: number; subtreeItems: number }

interface LightboxState {
  images: LibraryItem[]
  index: number
}

/** Which element under the pointer accepts a dropped card / external files. */
function dropKeyAt(x: number, y: number): string | null {
  const el = document.elementFromPoint(x, y)
  if (!el) return null
  const folderEl = el.closest('[data-folder-id]') as HTMLElement | null
  if (folderEl?.dataset.folderId) return folderEl.dataset.folderId
  const crumbEl = el.closest('[data-drop-folder-id]') as HTMLElement | null
  if (crumbEl) return crumbEl.dataset.dropFolderId ?? ''
  return null
}

function entryKey(entry: LibraryEntry): string {
  return entry.kind === 'folder' ? `f:${entry.folder.id}` : `i:${entry.item.id}`
}

// ---------------------------------------------------------------------------
// Virtualised grid / list of folder and item cards
// ---------------------------------------------------------------------------

interface VirtualCollectionProps {
  entries: LibraryEntry[]
  viewMode: LibraryViewMode
  resetKey: string
  selection: Set<string>
  draggingItemIds: Set<string>
  draggingFolderId: string | null
  renaming: RenameState | null
  onRenameChange: (value: string) => void
  onRenameCommit: () => void
  onRenameCancel: () => void
  requestThumbs: (ids: string[]) => void
  onCardPointerDown: (event: ReactMouseEvent, entry: LibraryEntry) => void
  onCardDoubleClick: (entry: LibraryEntry) => void
  onCardContextMenu: (event: ReactMouseEvent, entry: LibraryEntry) => void
  onBackgroundPointerDown: (event: ReactMouseEvent) => void
  /** Entry that should be scrolled into view (newly created folder). */
  focusEntryId: string | null
  /** Key of the folder card / crumb highlighted as a drop target. */
  dropTargetKey: string | null
  dropLabel: string | null
}

function VirtualCollection({
  entries,
  viewMode,
  resetKey,
  selection,
  draggingItemIds,
  draggingFolderId,
  renaming,
  onRenameChange,
  onRenameCommit,
  onRenameCancel,
  requestThumbs,
  onCardPointerDown,
  onCardDoubleClick,
  onCardContextMenu,
  onBackgroundPointerDown,
  focusEntryId,
  dropTargetKey,
  dropLabel
}: VirtualCollectionProps): JSX.Element {
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [viewport, setViewport] = useState({ width: 0, height: 0 })
  const [scrollTop, setScrollTop] = useState(0)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = (): void => {
      const next = { width: el.clientWidth, height: el.clientHeight }
      setViewport((previous) =>
        previous.width === next.width && previous.height === next.height ? previous : next
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const contentWidth = Math.max(0, viewport.width - CONTENT_PADDING_X * 2)
  const grid = useMemo(
    () =>
      computeGridMetrics({
        containerWidth: contentWidth,
        itemCount: entries.length,
        minColumnWidth: GRID_MIN_COLUMN_WIDTH,
        gap: GRID_GAP,
        metaHeight: GRID_META_HEIGHT
      }),
    [contentWidth, entries.length]
  )
  const list = useMemo(() => computeListMetrics(entries.length), [entries.length])

  const rows = viewMode === 'grid' ? grid.rows : list.rows
  const rowStride = viewMode === 'grid' ? grid.rowStride : list.rowStride
  const totalHeight = viewMode === 'grid' ? grid.totalHeight : list.totalHeight
  const visible = computeVisibleWindow({
    scrollTop,
    viewportHeight: viewport.height,
    totalRows: rows,
    rowStride,
    overscan: 2
  })
  const columns = viewMode === 'grid' ? grid.columns : 1

  // Jump back to the top when the folder / search / sort / first entry changes.
  useEffect(() => {
    const el = scrollRef.current
    if (el && el.scrollTop > 0) el.scrollTop = 0
    setScrollTop(0)
  }, [resetKey])

  // Scroll a freshly created folder into view once it appears in the list.
  const lastFocusedRef = useRef<string | null>(null)
  useEffect(() => {
    if (!focusEntryId) {
      lastFocusedRef.current = null
      return
    }
    if (lastFocusedRef.current === focusEntryId) return
    const index = entries.findIndex((entry) => entry.kind === 'folder' && entry.folder.id === focusEntryId)
    if (index < 0) return
    lastFocusedRef.current = focusEntryId
    const el = scrollRef.current
    if (!el) return
    const row = Math.floor(index / columns)
    const nextTop = Math.max(0, row * rowStride - 12)
    el.scrollTop = nextTop
    setScrollTop(el.scrollTop)
  }, [focusEntryId, entries, columns, rowStride])

  const visibleSlice = useMemo(
    () => entries.slice(visible.startRow * columns, visible.endRow * columns),
    [entries, visible.startRow, visible.endRow, columns]
  )
  const pendingIds = visibleSlice
    .filter((entry): entry is Extract<LibraryEntry, { kind: 'item' }> => entry.kind === 'item')
    .map((entry) => entry.item)
    .filter((item) => item.thumbState === 'pending')
    .map((item) => item.id)
  const pendingKey = pendingIds.join(',')
  useEffect(() => {
    if (!pendingKey) return
    const ids = pendingKey.split(',')
    const timer = window.setTimeout(() => requestThumbs(ids), THUMB_REQUEST_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
    // pendingKey encodes the exact set of visible pending ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingKey, requestThumbs])

  const renderedRows = chunkRows(entries, columns, visible.startRow, visible.endRow)

  const entryLookup = useMemo(() => {
    const map = new Map<string, LibraryEntry>()
    for (const entry of entries) map.set(entryKey(entry), entry)
    return map
  }, [entries])

  const findEntry = (target: EventTarget | null): LibraryEntry | null => {
    if (!(target instanceof Element)) return null
    const card = target.closest('[data-item-id],[data-folder-id]') as HTMLElement | null
    if (!card) return null
    if (card.dataset.itemId) return entryLookup.get(`i:${card.dataset.itemId}`) ?? null
    if (card.dataset.folderId) return entryLookup.get(`f:${card.dataset.folderId}`) ?? null
    return null
  }

  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>): void => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest?.('input,textarea,select')) return
    const entry = findEntry(event.target)
    if (entry) {
      onCardPointerDown(event, entry)
      return
    }
    // Clicks on the scrollbar itself are not "empty area" clicks.
    if (event.target === event.currentTarget) return
    onBackgroundPointerDown(event)
  }

  const handleDoubleClick = (event: ReactMouseEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement | null
    if (target?.closest?.('input,textarea,select,button')) return
    const entry = findEntry(event.target)
    if (entry) onCardDoubleClick(entry)
  }

  const handleContextMenu = (event: ReactMouseEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const target = event.target as HTMLElement | null
    if (target?.closest?.('input,textarea')) return
    const entry = findEntry(event.target)
    if (entry) onCardContextMenu(event, entry)
  }

  const renderEntry = (entry: LibraryEntry): JSX.Element => {
    if (entry.kind === 'folder') {
      const folder = entry.folder
      const isRenaming = renaming?.type === 'folder' && renaming.id === folder.id
      return (
        <FolderCard
          key={folder.id}
          folder={folder}
          variant={viewMode}
          childFolderCount={entry.childFolderCount}
          itemCount={entry.itemCount}
          locationLabel={entry.locationLabel}
          dragging={draggingFolderId === folder.id}
          dropTarget={dropTargetKey === folder.id}
          dropLabel={dropTargetKey === folder.id ? dropLabel : null}
          renaming={isRenaming}
          renameValue={isRenaming ? renaming?.value ?? '' : ''}
          onRenameChange={onRenameChange}
          onRenameCommit={onRenameCommit}
          onRenameCancel={onRenameCancel}
        />
      )
    }
    const item = entry.item
    const isRenaming = renaming?.type === 'item' && renaming.id === item.id
    return (
      <ItemCard
        key={item.id}
        item={item}
        variant={viewMode}
        dragging={draggingItemIds.has(item.id)}
        selected={selection.has(item.id)}
        locationLabel={entry.locationLabel}
        renaming={isRenaming}
        renameValue={isRenaming ? renaming?.value ?? '' : ''}
        onRenameChange={onRenameChange}
        onRenameCommit={onRenameCommit}
        onRenameCancel={onRenameCancel}
      />
    )
  }

  return (
    <div
      ref={scrollRef}
      className={`library-scroll library-scroll--${viewMode}`}
      onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      onMouseDown={handleMouseDown}
      onDoubleClick={handleDoubleClick}
      onContextMenu={handleContextMenu}
    >
      <div
        key={resetKey}
        className="library-canvas"
        style={{ height: totalHeight + CONTENT_PADDING_TOP + CONTENT_PADDING_BOTTOM }}
      >
        <div
          className="library-rows"
          data-at-top={visible.startRow === 0 ? 'true' : 'false'}
          style={{ transform: `translate3d(0, ${visible.startRow * rowStride}px, 0)` }}
        >
          {renderedRows.map(({ rowIndex, items: rowEntries }) => (
            <div
              key={rowIndex}
              className={`library-row library-row--${viewMode}`}
              style={
                viewMode === 'grid'
                  ? {
                      height: grid.cardHeight,
                      marginBottom: GRID_GAP,
                      gridTemplateColumns: `repeat(${grid.columns}, minmax(0, 1fr))`,
                      columnGap: GRID_GAP
                    }
                  : { height: list.rowHeight, marginBottom: LIST_GAP }
              }
            >
              {rowEntries.map((entry) => renderEntry(entry))}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// LibraryView
// ---------------------------------------------------------------------------

export function LibraryView({
  library,
  viewMode,
  hotkeyLabel,
  holdMode,
  hotkeyHeld,
  shadowPadding,
  thresholdMs,
  sortMode,
  onSortModeChange,
  settingsOpen,
  onCloseSettings,
  settings,
  setEscInterceptor,
  onExternalDragChange
}: LibraryViewProps): JSX.Element {
  const { folders, items, error, loaded } = library

  // ---- toast ---------------------------------------------------------------
  const [toast, setToast] = useState<ToastState | null>(null)
  const toastTimer = useRef<number | null>(null)
  const toastId = useRef(0)

  const showToast = useCallback((tone: ToastTone, text: string, durationMs?: number): void => {
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    toastId.current += 1
    setToast({ id: toastId.current, tone, text })
    const ms = durationMs ?? (tone === 'warn' ? 5200 : 3400)
    toastTimer.current = window.setTimeout(() => {
      toastTimer.current = null
      setToast(null)
    }, ms)
  }, [])

  useEffect(
    () => () => {
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current)
    },
    []
  )

  // ---- browsing state --------------------------------------------------------
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [selection, setSelection] = useState<Set<string>>(() => new Set())
  const [anchorId, setAnchorId] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<RenameState | null>(null)
  const [menu, setMenu] = useState<MenuState | null>(null)
  const [confirm, setConfirm] = useState<ConfirmState | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [lightbox, setLightbox] = useState<LightboxState | null>(null)
  const [dragState, setDragState] = useState<ActiveDrag | null>(null)
  const [osDragIds, setOsDragIds] = useState<Set<string>>(() => new Set())

  const crumbs = useMemo(() => folderBreadcrumb(folders, currentFolderId), [folders, currentFolderId])
  const built = useMemo(
    () => buildEntries({ folders, items, currentFolderId, query: searchQuery, sort: sortMode }),
    [folders, items, currentFolderId, searchQuery, sortMode]
  )
  const entries = built.entries
  const searching = built.searching
  const itemMap = useMemo(() => new Map(items.map((item) => [item.id, item])), [items])
  const folderMap = useMemo(() => new Map(folders.map((folder) => [folder.id, folder])), [folders])
  const orderedItemIds = useMemo(
    () =>
      entries
        .filter((entry): entry is Extract<LibraryEntry, { kind: 'item' }> => entry.kind === 'item')
        .map((entry) => entry.item.id),
    [entries]
  )
  const defaultDropFolderId = useMemo(() => {
    if (!searching) return built.effectiveFolderId
    if (currentFolderId !== null && folders.some((folder) => folder.id === currentFolderId)) {
      return currentFolderId
    }
    return null
  }, [searching, built.effectiveFolderId, currentFolderId, folders])

  // Stale folder id (deleted here or on disk): fall back to the root.
  useEffect(() => {
    if (currentFolderId !== null && crumbs === null) {
      setCurrentFolderId(null)
      setSelection(new Set())
      setAnchorId(null)
    }
  }, [currentFolderId, crumbs])

  // Drop selection entries that no longer exist (e.g. deleted in another view).
  useEffect(() => {
    setSelection((previous) => {
      if (previous.size === 0) return previous
      let changed = false
      const next = new Set<string>()
      for (const id of previous) {
        if (itemMap.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : previous
    })
    setAnchorId((previous) => (previous && itemMap.has(previous) ? previous : null))
  }, [itemMap])

  // A card being renamed can disappear (deleted, moved away).
  useEffect(() => {
    if (!renaming) return
    if (renaming.type === 'folder' && !folderMap.has(renaming.id)) setRenaming(null)
    if (renaming.type === 'item' && !itemMap.has(renaming.id)) setRenaming(null)
  }, [renaming, folderMap, itemMap])

  // ---- external drop ---------------------------------------------------------
  const internalDragRef = useRef(false)
  const currentFolderRef = useRef<string | null>(defaultDropFolderId)
  currentFolderRef.current = defaultDropFolderId

  const handleExternalDrop = async (
    droppedEntries: DropEntry[],
    skipped: string[],
    dropTargetKey: string | null
  ): Promise<void> => {
    const targetFolderId =
      dropTargetKey !== null
        ? dropTargetKey === ''
          ? null
          : folderMap.has(dropTargetKey)
            ? dropTargetKey
            : currentFolderRef.current
        : currentFolderRef.current
    const destName = targetFolderId === null ? '收藏库' : folderMap.get(targetFolderId)?.name ?? '文件夹'
    const elsewhere = targetFolderId !== currentFolderRef.current
    try {
      const result = await library.addDropped(droppedEntries, targetFolderId)
      const parts: string[] = []
      if (result.added.length > 0) {
        parts.push(
          elsewhere || targetFolderId !== null
            ? `已收藏 ${result.added.length} 项到「${destName}」`
            : `已收藏 ${result.added.length} 项`
        )
      }
      if (result.duplicates.length > 0) parts.push(`${result.duplicates.length} 项已在收藏中`)
      if (result.failed.length > 0) {
        const first = result.failed[0]
        const more = result.failed.length > 1 ? ` 等 ${result.failed.length} 项` : ''
        parts.push(`${first.name}${more}未收藏：${first.reason}`)
      }
      if (skipped.length > 0) {
        const shown = skipped.slice(0, 2).join('、')
        parts.push(`跳过：${shown}${skipped.length > 2 ? ` 等 ${skipped.length} 项` : ''}`)
      }
      let tone: ToastTone = 'ok'
      if (result.added.length === 0 && result.duplicates.length === 0) tone = 'warn'
      else if (result.failed.length > 0 || skipped.length > 0) tone = 'info'
      showToast(tone, parts.join('；') || '没有新增内容')
    } catch (err) {
      window.mistdock?.app.log('error', `addDropped failed: ${String(err)}`)
      showToast('warn', '收藏失败，请稍后重试')
    }
  }

  const handleDropSkipped = (skipped: string[]): void => {
    // Nothing was added, but keep the panel up briefly so the reason is seen
    // even when the shortcut was already released during the drag.
    window.mistdock?.library.dropSkipped()
    const shown = skipped.slice(0, 2).join('、')
    showToast(
      'warn',
      skipped.length > 0
        ? `没有可收藏的内容：${shown}${skipped.length > 2 ? ` 等 ${skipped.length} 项` : ''}`
        : '没有可收藏的内容'
    )
  }

  const { phase, hoverTargetKey } = useExternalDrop({
    onDrop: handleExternalDrop,
    onSkipped: handleDropSkipped,
    isIgnored: () => internalDragRef.current,
    shadowPadding
  })

  const externalActive = phase !== 'idle'
  useEffect(() => {
    onExternalDragChange(externalActive)
  }, [externalActive, onExternalDragChange])
  useEffect(
    () => () => {
      onExternalDragChange(false)
    },
    [onExternalDragChange]
  )

  // ---- freshness refs for window-level listeners -----------------------------
  const stateRef = useRef({
    folders,
    items,
    entries,
    itemMap,
    folderMap,
    orderedItemIds,
    selection,
    anchorId,
    currentFolderId,
    searching,
    renaming,
    menu,
    confirm,
    confirmBusy,
    lightbox,
    settingsOpen
  })
  stateRef.current = {
    folders,
    items,
    entries,
    itemMap,
    folderMap,
    orderedItemIds,
    selection,
    anchorId,
    currentFolderId,
    searching,
    renaming,
    menu,
    confirm,
    confirmBusy,
    lightbox,
    settingsOpen
  }

  // ---- rename ----------------------------------------------------------------
  const startRenameFolder = (folder: LibraryFolder): void => {
    setMenu(null)
    setRenaming({ type: 'folder', id: folder.id, value: folder.name })
  }

  const startRenameItem = (item: LibraryItem): void => {
    setMenu(null)
    setSelection(new Set([item.id]))
    setAnchorId(item.id)
    setRenaming({ type: 'item', id: item.id, value: item.name })
  }

  const commitRename = async (): Promise<void> => {
    const current = stateRef.current.renaming
    if (!current) return
    setRenaming(null)
    const typed = current.value.trim()
    if (!typed) {
      showToast('warn', '名称不能为空')
      return
    }
    if (current.type === 'folder') {
      const folder = stateRef.current.folderMap.get(current.id)
      if (!folder) return
      if (typed === folder.name) return
      const result = await library.renameFolder(current.id, current.value)
      if (!result.ok) {
        showToast('warn', result.error ?? '重命名失败')
        return
      }
      if (result.folder.name !== typed) {
        showToast('info', `已有同名文件夹，已重命名为「${result.folder.name}」`)
      }
    } else {
      const item = stateRef.current.itemMap.get(current.id)
      if (!item) return
      if (typed === item.name) return
      const result = await library.renameItem(current.id, current.value)
      if (!result.ok) {
        showToast('warn', result.error ?? '重命名失败')
        return
      }
      const suffix = result.item.storage === 'reference' ? '（仅修改显示名，原文件未改动）' : ''
      if (result.item.name !== typed) {
        showToast('info', `已有同名项目，已重命名为「${result.item.name}」${suffix}`)
      } else {
        showToast('ok', `已重命名为「${result.item.name}」${suffix}`)
      }
    }
  }

  // ---- navigation & selection ------------------------------------------------
  const navigate = (folderId: string | null): void => {
    setCurrentFolderId(folderId)
    setSelection(new Set())
    setAnchorId(null)
    setSearchQuery('')
    setRenaming(null)
    setMenu(null)
  }

  const clearSelection = (): void => {
    if (stateRef.current.selection.size === 0 && stateRef.current.anchorId === null) return
    setSelection(new Set())
    setAnchorId(null)
  }

  const selectRange = (fromId: string, toId: string): void => {
    const order = stateRef.current.orderedItemIds
    const a = order.indexOf(fromId)
    const b = order.indexOf(toId)
    if (a < 0 || b < 0) {
      setSelection(new Set([toId]))
      return
    }
    const [start, end] = a <= b ? [a, b] : [b, a]
    setSelection(new Set(order.slice(start, end + 1)))
  }

  const handleCardPointerDown = (event: ReactMouseEvent, entry: LibraryEntry): void => {
    if (event.button !== 0) return
    if (internalDragRef.current) return
    // Leave the rename input / toolbar controls alone.
    const target = event.target as HTMLElement | null
    if (target?.closest?.('input,textarea,select,button')) return
    const active = document.activeElement
    if (
      active instanceof HTMLElement &&
      active !== document.body &&
      (active.tagName === 'INPUT' || active.tagName === 'SELECT' || active.tagName === 'TEXTAREA')
    ) {
      active.blur()
    }
    // Keep the press from starting a text selection or focus dance.
    event.preventDefault()

    const state = stateRef.current
    if (entry.kind === 'folder') {
      const folder = entry.folder
      setSelection((previous) => (previous.size > 0 ? new Set() : previous))
      setAnchorId(null)
      pendingPressRef.current = {
        kind: 'folder',
        id: folder.id,
        startX: event.screenX,
        startY: event.screenY,
        dragIds: [],
        label: folder.name,
        collapseToId: null,
        toggleOffOnClick: false
      }
      return
    }

    const item = entry.item
    const id = item.id
    // While the hold shortcut is physically down (Shift+Z, Ctrl+Shift+Space…)
    // its modifier keys are not click modifiers: the user is holding the panel
    // open and reaching for a card. Ignore them so the press selects/drags the
    // card under the pointer instead of range-selecting (Shift) or toggling
    // the selection (Ctrl). Without this a Shift-based shortcut could never
    // start a drag, because the Shift branch below returns before arming one.
    const chordHeld = hotkeyHeld
    const additive = !chordHeld && (event.ctrlKey || event.metaKey)
    if (additive) {
      // Ctrl + click toggles selection. Ctrl + drag is reserved for "copy here",
      // so the press must still arm a drag (dragging the resulting selection).
      const state = stateRef.current
      const wasSelected = state.selection.has(id)
      if (!wasSelected) {
        setSelection((previous) => {
          const next = new Set(previous)
          next.add(id)
          return next
        })
      }
      setAnchorId(id)
      const dragSelection = new Set(state.selection)
      if (wasSelected) dragSelection.delete(id)
      else dragSelection.add(id)
      let dragIds = state.orderedItemIds.filter((entryId) => dragSelection.has(entryId))
      if (dragIds.length === 0) dragIds = [id]
      pendingPressRef.current = {
        kind: 'item',
        id,
        startX: event.screenX,
        startY: event.screenY,
        dragIds,
        label: dragIds.length > 1 ? `拖动 ${dragIds.length} 项` : item.name,
        collapseToId: null,
        toggleOffOnClick: wasSelected
      }
      return
    }
    if (!chordHeld && event.shiftKey) {
      const from = state.anchorId && state.itemMap.has(state.anchorId) ? state.anchorId : id
      selectRange(from, id)
      return
    }

    let dragIds: string[]
    let collapseToId: string | null = null
    if (state.selection.has(id)) {
      dragIds = state.orderedItemIds.filter((entryId) => state.selection.has(entryId))
      if (!dragIds.includes(id)) dragIds = [id, ...dragIds]
      if (state.selection.size > 1) collapseToId = id
    } else {
      dragIds = [id]
      setSelection(new Set([id]))
      setAnchorId(id)
    }
    const label = dragIds.length > 1 ? `拖动 ${dragIds.length} 项` : item.name
    pendingPressRef.current = {
      kind: 'item',
      id,
      startX: event.screenX,
      startY: event.screenY,
      dragIds,
      label,
      collapseToId,
      toggleOffOnClick: false
    }
  }

  const handleBackgroundPointerDown = (event: ReactMouseEvent): void => {
    if (event.button !== 0) return
    const target = event.target as HTMLElement | null
    if (target?.closest?.('input,textarea,select,button')) return
    clearSelection()
    setMenu(null)
  }

  // ---- double click / open / preview -----------------------------------------
  const openItemWithToast = async (item: LibraryItem): Promise<void> => {
    const result = await library.openItem(item.id)
    if (!result.ok) showToast('warn', result.error ?? '无法打开文件')
  }

  const openPreview = (item: LibraryItem): void => {
    const state = stateRef.current
    const images = state.entries
      .filter((entry): entry is Extract<LibraryEntry, { kind: 'item' }> => entry.kind === 'item')
      .map((entry) => entry.item)
      .filter((candidate) => candidate.kind === 'image')
    let index = images.findIndex((candidate) => candidate.id === item.id)
    if (index < 0) {
      images.splice(0, images.length, item)
      index = 0
    }
    setMenu(null)
    setLightbox({ images, index })
  }

  const handleCardDoubleClick = (entry: LibraryEntry): void => {
    setMenu(null)
    if (entry.kind === 'folder') {
      navigate(entry.folder.id)
      return
    }
    const item = entry.item
    if (item.kind === 'image') openPreview(item)
    else void openItemWithToast(item)
  }

  // ---- create folder -----------------------------------------------------------
  const handleCreateFolder = async (): Promise<void> => {
    if (searching) setSearchQuery('')
    const result = await library.createFolder(currentFolderRef.current)
    if (!result.ok) {
      showToast('warn', result.error ?? '新建文件夹失败')
      return
    }
    setRenaming({ type: 'folder', id: result.folder.id, value: result.folder.name })
  }

  // ---- delete flows ------------------------------------------------------------
  const performDeleteItems = async (ids: string[], permanent: boolean): Promise<void> => {
    setConfirmBusy(true)
    try {
      const result = await library.deleteItems(ids, { permanent })
      setConfirm(null)
      const deletedSet = new Set(ids)
      if (result.deleted > 0) {
        setSelection((previous) => {
          const next = new Set<string>()
          for (const id of previous) if (!deletedSet.has(id)) next.add(id)
          return next
        })
      }
      if (result.failed.length > 0) {
        const first = result.failed[0]
        const lead = result.deleted > 0 ? `已删除 ${result.deleted} 项；` : ''
        showToast('warn', `${lead}「${first.name}」${first.reason}`)
      } else if (result.deleted > 0) {
        showToast('ok', permanent ? `已彻底删除 ${result.deleted} 项（原文件已移入回收站）` : `已移除 ${result.deleted} 项收藏`)
      } else if (result.error) {
        showToast('warn', result.error)
      }
    } catch (err) {
      setConfirm(null)
      window.mistdock?.app.log('error', `deleteItems failed: ${String(err)}`)
      showToast('warn', '删除失败，请稍后重试')
    } finally {
      setConfirmBusy(false)
    }
  }

  const requestDeleteItems = (ids: string[], permanent: boolean): void => {
    const targets = ids.map((id) => itemMap.get(id)).filter((item): item is LibraryItem => !!item)
    if (targets.length === 0) return
    if (permanent) {
      const references = targets.filter((item) => item.storage === 'reference')
      if (references.length === 0) {
        showToast('info', '所选项目没有外部原文件，使用普通删除即可')
        return
      }
      setConfirm({
        kind: 'permanent-items',
        ids: targets.map((item) => item.id),
        referenceNames: references.map((item) => item.name)
      })
      return
    }
    const nonReference = targets.filter((item) => item.storage !== 'reference').length
    if (nonReference > 0) {
      setConfirm({
        kind: 'delete-items',
        ids: targets.map((item) => item.id),
        names: targets.map((item) => item.name),
        nonReferenceCount: nonReference
      })
      return
    }
    void performDeleteItems(targets.map((item) => item.id), false)
  }

  const requestDeleteFolder = (folder: LibraryFolder): void => {
    const stats = folderStats(folders, items, folder.id)
    setConfirm({
      kind: 'delete-folder',
      folderId: folder.id,
      folderName: folder.name,
      subtreeFolders: stats.subtreeFolders,
      subtreeItems: stats.subtreeItems
    })
  }

  const performConfirm = async (): Promise<void> => {
    const pending = stateRef.current.confirm
    if (!pending || confirmBusy) return
    if (pending.kind === 'delete-folder') {
      setConfirmBusy(true)
      try {
        const result = await library.deleteFolder(pending.folderId)
        setConfirm(null)
        if (!result.ok) {
          showToast('warn', result.error ?? '删除文件夹失败')
          return
        }
        const state = stateRef.current
        if (state.currentFolderId !== null) {
          const subtree = collectSubtreeIds(state.folders, pending.folderId)
          if (subtree.has(state.currentFolderId)) navigate(null)
        }
        showToast('ok', `已删除文件夹「${pending.folderName}」（${result.removedFolders} 个文件夹、${result.removedItems} 项收藏）`)
      } catch (err) {
        setConfirm(null)
        window.mistdock?.app.log('error', `deleteFolder failed: ${String(err)}`)
        showToast('warn', '删除文件夹失败，请稍后重试')
      } finally {
        setConfirmBusy(false)
      }
      return
    }
    await performDeleteItems(pending.ids, pending.kind === 'permanent-items')
  }

  // ---- move / copy ---------------------------------------------------------------
  const performTransfer = async (
    ids: string[],
    targetFolderId: string | null,
    action: 'move' | 'copy'
  ): Promise<void> => {
    const destName =
      targetFolderId === null ? '收藏库' : stateRef.current.folderMap.get(targetFolderId)?.name ?? '文件夹'
    if (action === 'move') {
      const result = await library.moveItems(ids, targetFolderId)
      if (!result.ok) {
        showToast('warn', result.error ?? '移动失败')
        return
      }
      if (result.moved === 0) {
        showToast('info', '所选收藏已经在目标文件夹中')
        return
      }
      setSelection(new Set())
      setAnchorId(null)
      showToast('ok', `已移动 ${result.moved} 项到「${destName}」`)
      return
    }
    const result = await library.copyItems(ids, targetFolderId)
    if (result.items.length === 0) {
      showToast('warn', result.error ?? result.failed[0]?.reason ?? '复制失败')
      return
    }
    const extra =
      result.failed.length > 0 ? `，${result.failed.length} 项失败：${result.failed[0].reason}` : ''
    showToast(result.failed.length > 0 ? 'info' : 'ok', `已复制 ${result.items.length} 项到「${destName}」${extra}`)
  }

  const handleReveal = async (item: LibraryItem): Promise<void> => {
    const result = await library.revealItem(item.id)
    if (!result.ok) showToast('warn', result.error ?? '无法在资源管理器中显示')
  }

  const handleCopyPath = async (item: LibraryItem): Promise<void> => {
    const result = await library.copyItemPath(item.id)
    if (result.ok) showToast('ok', '已复制文件路径')
    else showToast('warn', result.error ?? '复制路径失败')
  }

  // ---- context menu ----------------------------------------------------------------
  const handleCardContextMenu = (event: ReactMouseEvent, entry: LibraryEntry): void => {
    const state = stateRef.current
    if (entry.kind === 'folder') {
      setAnchorId(null)
      setMenu({
        x: event.clientX,
        y: event.clientY,
        target: { type: 'folder', folderId: entry.folder.id },
        mode: 'main'
      })
      return
    }
    const id = entry.item.id
    let ids: string[]
    if (state.selection.has(id) && state.selection.size > 1) {
      ids = state.orderedItemIds.filter((entryId) => state.selection.has(entryId))
    } else {
      ids = [id]
      setSelection(new Set([id]))
      setAnchorId(id)
    }
    setMenu({
      x: event.clientX,
      y: event.clientY,
      target: { type: 'items', ids, primaryId: id },
      mode: 'main'
    })
  }

  const buildMenuEntries = (current: MenuState): { title?: string; entries: MenuEntry[] } => {
    const state = stateRef.current
    const folderTree = buildFolderTree(state.folders)

    if (current.target.type === 'folder') {
      const folder = state.folderMap.get(current.target.folderId)
      if (!folder) return { entries: [] }
      const entries: MenuEntry[] = [
        {
          id: 'open',
          label: '打开',
          icon: <FolderOpen size={14} strokeWidth={1.7} />,
          onSelect: () => navigate(folder.id)
        },
        {
          id: 'rename',
          label: '重命名',
          icon: <Pencil size={14} strokeWidth={1.7} />,
          onSelect: () => startRenameFolder(folder)
        },
        { id: 'sep-a', separator: true },
        {
          id: 'delete',
          label: '删除文件夹…',
          icon: <Trash2 size={14} strokeWidth={1.7} />,
          danger: true,
          onSelect: () => requestDeleteFolder(folder)
        }
      ]
      return { title: folder.name, entries }
    }

    const ids = current.target.ids
    const primary = state.itemMap.get(current.target.primaryId)
    if (!primary) return { entries: [] }
    const multi = ids.length > 1

    if (current.mode !== 'main') {
      const action = current.mode
      const itemsForIds = ids.map((id) => state.itemMap.get(id)).filter((item): item is LibraryItem => !!item)
      const allIn = (folderId: string | null): boolean =>
        itemsForIds.length > 0 && itemsForIds.every((item) => item.folderId === folderId)
      const entries: MenuEntry[] = [
        {
          id: 'back',
          label: '返回',
          icon: <ArrowLeft size={14} strokeWidth={1.7} />,
          onSelect: () => setMenu({ ...current, mode: 'main' })
        },
        { id: 'sep-back', separator: true },
        {
          id: 'target-root',
          label: '收藏库（根目录）',
          icon: <Library size={14} strokeWidth={1.7} />,
          disabled: action === 'move' && allIn(null),
          hint: action === 'move' && allIn(null) ? '已在此处' : undefined,
          onSelect: () => void performTransfer(ids, null, action)
        },
        ...folderTree.map<MenuEntry>((node) => ({
          id: `target-${node.folder.id}`,
          label: node.folder.name,
          indent: node.depth + 1,
          icon: <Folder size={14} strokeWidth={1.7} />,
          disabled: action === 'move' && allIn(node.folder.id),
          hint: action === 'move' && allIn(node.folder.id) ? '已在此处' : undefined,
          onSelect: () => void performTransfer(ids, node.folder.id, action)
        }))
      ]
      return {
        title: action === 'move' ? `移动 ${ids.length} 项到…` : `复制 ${ids.length} 项到…`,
        entries
      }
    }

    const entries: MenuEntry[] = []
    if (!multi) {
      if (primary.kind === 'image') {
        entries.push({
          id: 'preview',
          label: '预览图片',
          icon: <Eye size={14} strokeWidth={1.7} />,
          hint: '双击',
          onSelect: () => openPreview(primary)
        })
      }
      entries.push({
        id: 'open',
        label: '打开',
        icon: <ExternalLink size={14} strokeWidth={1.7} />,
        hint: primary.kind === 'image' ? undefined : '双击',
        onSelect: () => void openItemWithToast(primary)
      })
      entries.push({
        id: 'reveal',
        label: '在资源管理器中显示',
        icon: <FolderOpen size={14} strokeWidth={1.7} />,
        onSelect: () => void handleReveal(primary)
      })
      entries.push({
        id: 'copy-path',
        label: '复制路径',
        icon: <Copy size={14} strokeWidth={1.7} />,
        onSelect: () => void handleCopyPath(primary)
      })
      entries.push({ id: 'sep-a', separator: true })
      entries.push({
        id: 'rename',
        label: '重命名',
        icon: <Pencil size={14} strokeWidth={1.7} />,
        hint: 'F2',
        onSelect: () => startRenameItem(primary)
      })
    }
    entries.push({
      id: 'move',
      label: multi ? `移动 ${ids.length} 项到…` : '移动到…',
      icon: <FolderInput size={14} strokeWidth={1.7} />,
      onSelect: () => setMenu({ ...current, mode: 'move' })
    })
    entries.push({
      id: 'copy',
      label: multi ? `复制 ${ids.length} 项到…` : '复制到…',
      icon: <Files size={14} strokeWidth={1.7} />,
      onSelect: () => setMenu({ ...current, mode: 'copy' })
    })
    entries.push({ id: 'sep-b', separator: true })
    const targets = ids.map((id) => state.itemMap.get(id)).filter((item): item is LibraryItem => !!item)
    const hasNonReference = targets.some((item) => item.storage !== 'reference')
    const references = targets.filter((item) => item.storage === 'reference')
    entries.push({
      id: 'delete',
      label: multi ? `删除 ${ids.length} 项` : '删除',
      icon: <Trash2 size={14} strokeWidth={1.7} />,
      danger: true,
      hint: hasNonReference ? '库内副本一并删除' : '不删除原文件',
      onSelect: () => requestDeleteItems(ids, false)
    })
    if (references.length > 0) {
      entries.push({
        id: 'delete-permanent',
        label: multi ? `彻底删除 ${references.length} 项的原文件…` : '彻底删除原文件…',
        icon: <Trash2 size={14} strokeWidth={1.7} />,
        danger: true,
        hint: '原文件移入回收站',
        onSelect: () => requestDeleteItems(ids, true)
      })
    }
    return {
      title: multi ? `已选 ${ids.length} 项` : primary.name,
      entries
    }
  }

  // ---- drag & drop (internal move / copy, hand-off to OS drag-out) -------------------
  const pendingPressRef = useRef<PendingPress | null>(null)
  const dragRef = useRef<ActiveDrag | null>(null)
  const ghostRef = useRef<HTMLDivElement | null>(null)

  const resolveDropTarget = (
    drag: Pick<ActiveDrag, 'kind' | 'ids' | 'folderId'>,
    x: number,
    y: number,
    ctrl: boolean
  ): { key: string | null; effect: 'move' | 'copy' } => {
    const state = stateRef.current
    const rawKey = dropKeyAt(x, y)
    if (rawKey === null) return { key: null, effect: ctrl && drag.kind === 'item' ? 'copy' : 'move' }
    const targetFolderId = rawKey === '' ? null : rawKey
    if (drag.kind === 'folder') {
      const folderId = drag.folderId
      if (!folderId) return { key: null, effect: 'move' }
      if (targetFolderId !== null) {
        if (!state.folderMap.has(targetFolderId)) return { key: null, effect: 'move' }
        if (collectSubtreeIds(state.folders, folderId).has(targetFolderId)) return { key: null, effect: 'move' }
      }
      const folder = state.folderMap.get(folderId)
      if (folder && folder.parentId === targetFolderId) return { key: null, effect: 'move' }
      return { key: rawKey, effect: 'move' }
    }
    if (targetFolderId !== null && !state.folderMap.has(targetFolderId)) return { key: null, effect: 'move' }
    const effect: 'move' | 'copy' = ctrl ? 'copy' : 'move'
    if (effect === 'move' && !state.searching) {
      const currentFolder = state.currentFolderId
      const inCurrent = drag.ids.every((id) => (state.itemMap.get(id)?.folderId ?? null) === currentFolder)
      if (inCurrent && targetFolderId === currentFolder) return { key: null, effect }
    }
    return { key: rawKey, effect }
  }

  const cancelInternalDrag = (): void => {
    if (!dragRef.current) return
    dragRef.current = null
    pendingPressRef.current = null
    internalDragRef.current = false
    setDragState(null)
    window.mistdock?.library.setInternalDrag(false)
  }

  const handOffToOsDrag = (drag: ActiveDrag): void => {
    const ids = drag.ids
    dragRef.current = null
    setDragState(null)
    // Keep ignoring HTML5 drag events and keep the internal-drag blocker
    // active until the main process returns from the blocking OLE drag loop.
    setOsDragIds(new Set(ids))
    library
      .dragOut(ids)
      .then((result) => {
        internalDragRef.current = false
        setOsDragIds(new Set())
        window.mistdock?.library.setInternalDrag(false)
        if (!result.ok) showToast('warn', result.error ?? '拖出失败，请重试')
      })
      .catch((err: unknown) => {
        internalDragRef.current = false
        setOsDragIds(new Set())
        window.mistdock?.library.setInternalDrag(false)
        window.mistdock?.app.log('error', `dragOut failed: ${String(err)}`)
        showToast('warn', '拖出失败，请重试')
      })
  }

  const finishInternalDrag = (drag: ActiveDrag): void => {
    const overKey = drag.overKey
    dragRef.current = null
    internalDragRef.current = false
    setDragState(null)
    window.mistdock?.library.setInternalDrag(false)
    if (overKey === null) return
    if (drag.kind === 'folder') {
      if (!drag.folderId) return
      const targetParent = overKey === '' ? null : overKey
      const destName = folderPathLabel(folders, targetParent)
      const source = stateRef.current.folderMap.get(drag.folderId)
      void library.moveFolder(drag.folderId, targetParent).then((result) => {
        if (!result.ok) {
          showToast('warn', result.error ?? '移动文件夹失败')
          return
        }
        if (source && result.folder.name !== source.name) {
          showToast('info', `目标位置已有同名文件夹，已移动并重命名为「${result.folder.name}」`)
        } else {
          showToast('ok', `已将文件夹移动到「${destName}」`)
        }
      })
      return
    }
    const ids = drag.ids
    const targetFolderId = overKey === '' ? null : overKey
    void performTransfer(ids, targetFolderId, drag.effect)
  }

  const isPointerOutsidePanel = (x: number, y: number): boolean => {
    const panel = document.querySelector('.glass-panel')
    if (!panel) return x < 0 || y < 0 || x > window.innerWidth || y > window.innerHeight
    const rect = panel.getBoundingClientRect()
    return x < rect.left || x > rect.right || y < rect.top || y > rect.bottom
  }

  const handleWindowMouseMove = (event: MouseEvent): void => {
    const press = pendingPressRef.current
    if (press) {
      if ((event.buttons & 1) === 0) {
        pendingPressRef.current = null
        return
      }
      const dx = event.screenX - press.startX
      const dy = event.screenY - press.startY
      if (dx * dx + dy * dy < DRAG_START_DISTANCE_PX * DRAG_START_DISTANCE_PX) return
      pendingPressRef.current = null
      const drag: ActiveDrag = {
        kind: press.kind,
        ids: press.kind === 'item' ? press.dragIds : [],
        folderId: press.kind === 'folder' ? press.id : null,
        label: press.label,
        x: event.clientX,
        y: event.clientY,
        overKey: null,
        // Ctrl held as the drag starts = copy (the pointer may cross the
        // threshold with Ctrl already down). The shortcut's own Ctrl does not
        // count while the chord is held.
        effect:
          press.kind === 'item' && !hotkeyHeld && (event.ctrlKey || event.metaKey)
            ? 'copy'
            : 'move'
      }
      dragRef.current = drag
      internalDragRef.current = true
      window.mistdock?.library.setInternalDrag(true)
      setMenu(null)
      setDragState(drag)
      return
    }
    const drag = dragRef.current
    if (!drag) return
    if ((event.buttons & 1) === 0) {
      cancelInternalDrag()
      return
    }
    if (drag.kind === 'item' && isPointerOutsidePanel(event.clientX, event.clientY)) {
      // Leaving the panel with a card: hand the drag over to the OS so files
      // can be dropped into Figma / AI tools / browsers and Explorer.
      handOffToOsDrag(drag)
      return
    }
    const target = resolveDropTarget(
      drag,
      event.clientX,
      event.clientY,
      !hotkeyHeld && (event.ctrlKey || event.metaKey)
    )
    const next: ActiveDrag = {
      ...drag,
      x: event.clientX,
      y: event.clientY,
      overKey: target.key,
      effect: target.effect
    }
    dragRef.current = next
    // The ghost follows the cursor through the DOM directly; a React render
    // per mousemove would re-reconcile the whole card grid for nothing.
    // Re-render only when the drop target or the move/copy mode changes.
    if (ghostRef.current) {
      ghostRef.current.style.transform = dragGhostTransform(next.x, next.y)
    }
    if (target.key !== drag.overKey || target.effect !== drag.effect) {
      setDragState(next)
    }
  }

  const handleWindowMouseUp = (): void => {
    const press = pendingPressRef.current
    if (press) {
      pendingPressRef.current = null
      if (press.kind === 'item' && press.toggleOffOnClick) {
        const id = press.id
        setSelection((previous) => {
          if (!previous.has(id)) return previous
          const next = new Set(previous)
          next.delete(id)
          return next
        })
      } else if (press.kind === 'item' && press.collapseToId) {
        setSelection(new Set([press.collapseToId]))
        setAnchorId(press.collapseToId)
      }
      return
    }
    const drag = dragRef.current
    if (drag) finishInternalDrag(drag)
  }

  const handleWindowKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'F2') return
    const target = event.target as HTMLElement | null
    if (target?.closest?.('input,textarea,select')) return
    if (stateRef.current.renaming || settingsOpen) return
    if (stateRef.current.selection.size !== 1) return
    const id = [...stateRef.current.selection][0]
    const item = stateRef.current.itemMap.get(id)
    if (!item) return
    event.preventDefault()
    startRenameItem(item)
  }

  const latestHandlers = useRef({
    move: handleWindowMouseMove,
    up: handleWindowMouseUp,
    key: handleWindowKeyDown
  })
  latestHandlers.current = {
    move: handleWindowMouseMove,
    up: handleWindowMouseUp,
    key: handleWindowKeyDown
  }

  useEffect(() => {
    const onMove = (event: MouseEvent): void => latestHandlers.current.move(event)
    const onUp = (): void => latestHandlers.current.up()
    const onBlur = (): void => {
      pendingPressRef.current = null
    }
    const onKey = (event: KeyboardEvent): void => latestHandlers.current.key(event)
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('blur', onBlur)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('keydown', onKey)
      if (internalDragRef.current) {
        internalDragRef.current = false
        window.mistdock?.library.setInternalDrag(false)
      }
    }
  }, [])

  // ---- Esc handling (registered with App; runs before the global hide) ---------------
  const handleMigrate = async (): Promise<void> => {
    const result = await library.migrate()
    if (result.ok) {
      showToast('ok', `收藏库已迁移到 ${result.libraryPath}（共复制 ${result.copiedFiles} 个文件）`, 5200)
    } else if (!result.canceled) {
      showToast('warn', result.error ?? '迁移收藏库失败')
    }
  }

  const handleSettingsUpdate = useCallback(
    async (patch: SettingsPatch) => settings.update(patch),
    [settings]
  )

  const escHandlerRef = useRef<() => boolean>(() => false)
  escHandlerRef.current = (): boolean => {
    const state = stateRef.current
    if (dragRef.current) {
      cancelInternalDrag()
      return true
    }
    if (state.confirm) {
      if (!state.confirmBusy) setConfirm(null)
      return true
    }
    if (state.lightbox) {
      setLightbox(null)
      return true
    }
    if (state.menu) {
      setMenu(null)
      return true
    }
    if (settingsOpen) {
      onCloseSettings()
      return true
    }
    if (state.renaming) {
      setRenaming(null)
      return true
    }
    if (searchQuery.trim().length > 0) {
      setSearchQuery('')
      return true
    }
    return false
  }

  useEffect(() => {
    setEscInterceptor(() => escHandlerRef.current?.() ?? false)
    return () => setEscInterceptor(null)
  }, [setEscInterceptor])

  // ---- derived render state ----------------------------------------------------------
  const highlightKey = dragState ? dragState.overKey : phase === 'hover' ? hoverTargetKey : null
  const highlightMode: 'move' | 'copy' | 'drop' = dragState
    ? dragState.effect
    : phase === 'hover'
      ? 'drop'
      : 'move'
  const dropLabel =
    highlightMode === 'copy' ? '复制到此处' : highlightMode === 'drop' ? '收藏到此文件夹' : '移动到此文件夹'
  const draggingIdsKey = dragState?.kind === 'item' ? dragState.ids.join('|') : ''
  const draggingItemIds = useMemo(() => {
    const set = new Set(osDragIds)
    if (draggingIdsKey) for (const id of draggingIdsKey.split('|')) set.add(id)
    return set
  }, [osDragIds, draggingIdsKey])
  const draggingFolderId = dragState?.kind === 'folder' ? dragState.folderId : null

  // Stable callbacks handed to the memoised cards. commitRename itself closes
  // over fresh render state, so it is reached through a ref.
  const commitRenameRef = useRef(commitRename)
  commitRenameRef.current = commitRename
  const handleRenameChange = useCallback((value: string): void => {
    setRenaming((previous) => (previous ? { ...previous, value } : previous))
  }, [])
  const handleRenameCommit = useCallback((): void => {
    void commitRenameRef.current()
  }, [])
  const handleRenameCancel = useCallback((): void => {
    setRenaming(null)
  }, [])
  const firstKey = entries[0] ? entryKey(entries[0]) : ''
  const resetKey = `${searching ? `q:${searchQuery.trim()}` : `f:${built.effectiveFolderId ?? ''}`}|${sortMode}|${firstKey}`
  const currentFolderName = currentFolderId !== null ? folderMap.get(currentFolderId)?.name ?? null : null
  const focusEntryId = renaming?.type === 'folder' ? renaming.id : null
  const menuContent = menu ? buildMenuEntries(menu) : null

  // ---- body --------------------------------------------------------------------------
  let body: JSX.Element
  if (error) {
    body = (
      <div className="library-error" role="alert">
        <strong>收藏库暂时不可用</strong>
        <span>{error}</span>
      </div>
    )
  } else if (!loaded) {
    body = <div className="library-loading" aria-hidden="true" />
  } else if (folders.length === 0 && items.length === 0) {
    body = <EmptyLibrary hotkeyLabel={hotkeyLabel} holdMode={holdMode} thresholdMs={thresholdMs} />
  } else if (entries.length === 0) {
    body = searching ? (
      <div className="folder-empty">
        <div className="folder-empty-icon" aria-hidden="true">
          <SearchX size={26} strokeWidth={1.5} />
        </div>
        <strong>没有找到匹配的内容</strong>
        <span>没有名称或扩展名匹配「{searchQuery.trim()}」的收藏或文件夹</span>
        <button type="button" className="btn btn--ghost" onClick={() => setSearchQuery('')}>
          清除搜索
        </button>
      </div>
    ) : (
      <div className="folder-empty">
        <div className="folder-empty-icon" aria-hidden="true">
          {currentFolderId === null ? <FolderPlus size={26} strokeWidth={1.5} /> : <Folder size={26} strokeWidth={1.5} />}
        </div>
        <strong>
          {currentFolderId === null ? '这里还没有内容' : `「${currentFolderName ?? '文件夹'}」还是空的`}
        </strong>
        <span>
          把文件或图片直接拖进面板即可收藏到{currentFolderId === null ? '收藏库' : '当前文件夹'}；也可以把卡片拖到文件夹或面包屑上移动。
        </span>
        {currentFolderId !== null && (
          <button type="button" className="btn btn--ghost" onClick={() => navigate(null)}>
            回到收藏库
          </button>
        )}
      </div>
    )
  } else {
    body = (
      <VirtualCollection
        entries={entries}
        viewMode={viewMode}
        resetKey={resetKey}
        selection={selection}
        draggingItemIds={draggingItemIds}
        draggingFolderId={draggingFolderId}
        renaming={renaming}
        onRenameChange={handleRenameChange}
        onRenameCommit={handleRenameCommit}
        onRenameCancel={handleRenameCancel}
        requestThumbs={library.requestThumbs}
        onCardPointerDown={handleCardPointerDown}
        onCardDoubleClick={handleCardDoubleClick}
        onCardContextMenu={handleCardContextMenu}
        onBackgroundPointerDown={handleBackgroundPointerDown}
        focusEntryId={focusEntryId}
        dropTargetKey={highlightKey}
        dropLabel={dropLabel}
      />
    )
  }

  const showToolbar = !error && loaded

  return (
    <div className="library-view">
      {showToolbar && (
        <Toolbar
          breadcrumbs={crumbs ?? [{ id: null, name: '收藏库' }]}
          onNavigate={navigate}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          sortMode={sortMode}
          onSortChange={onSortModeChange}
          onCreateFolder={() => void handleCreateFolder()}
          dragActive={dragState !== null || phase === 'hover'}
          dropTargetKey={highlightKey}
          dropMode={highlightMode}
          disabled={dragState !== null}
        />
      )}

      {body}

      {dragState &&
        createPortal(
          <div
            ref={ghostRef}
            className={`drag-ghost ${dragState.overKey !== null ? 'is-over' : ''}`}
            style={{
              transform: dragGhostTransform(
                (dragRef.current ?? dragState).x,
                (dragRef.current ?? dragState).y
              )
            }}
            aria-hidden="true"
          >
            {dragState.kind === 'folder' ? (
              <Folder size={14} strokeWidth={1.8} />
            ) : (
              <Files size={14} strokeWidth={1.8} />
            )}
            <span className="drag-ghost-label">{dragState.label}</span>
            {dragState.kind === 'item' && dragState.overKey !== null && (
              <em className="drag-ghost-mode">{dragState.effect === 'copy' ? '复制' : '移动'}</em>
            )}
            {dragState.kind === 'item' && dragState.overKey === null && (
              <em className="drag-ghost-mode">拖到文件夹移动 · 拖出面板拖出文件</em>
            )}
          </div>,
          document.body
        )}

      {menu && menuContent && menuContent.entries.length > 0 && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          title={menuContent.title}
          entries={menuContent.entries}
          onClose={() => setMenu(null)}
        />
      )}

      {confirm && (
        <ConfirmDialog
          title={
            confirm.kind === 'delete-folder'
              ? `删除文件夹「${confirm.folderName}」？`
              : confirm.kind === 'permanent-items'
                ? `彻底删除 ${confirm.referenceNames.length} 项的原文件？`
                : `删除 ${confirm.ids.length} 项收藏？`
          }
          description={
            confirm.kind === 'delete-folder' ? (
              <>
                <p>
                  将删除该文件夹
                  {confirm.subtreeFolders > 1 ? `及其中的 ${confirm.subtreeFolders - 1} 个子文件夹` : ''}
                  {confirm.subtreeItems > 0 ? `，以及 ${confirm.subtreeItems} 项收藏的索引` : ''}。
                </p>
                <p className="dialog-note">
                  引用模式的原文件会保留在磁盘上；复制模式和网页图片保存在收藏库里的副本会被删除。此操作无法撤销。
                </p>
              </>
            ) : confirm.kind === 'permanent-items' ? (
              <>
                <p>
                  {confirm.referenceNames.slice(0, 3).join('、')}
                  {confirm.referenceNames.length > 3 ? ` 等 ${confirm.referenceNames.length} 项` : ''}
                  的原始文件会被移入系统回收站，同时移除收藏卡片。
                </p>
                <p className="dialog-note">之后可以从回收站还原文件，但收藏卡片不会自动恢复。</p>
              </>
            ) : (
              <>
                <p>
                  其中 {confirm.nonReferenceCount} 项以复制/下载方式保存在收藏库中，其库内副本会被一并删除，无法恢复。
                </p>
                <p className="dialog-note">
                  {confirm.ids.length > confirm.nonReferenceCount
                    ? '其余引用模式的收藏只会移除索引，不会改动原文件。'
                    : '这些项目没有引用外部原文件。'}
                </p>
              </>
            )
          }
          confirmLabel={
            confirm.kind === 'delete-folder'
              ? '删除文件夹'
              : confirm.kind === 'permanent-items'
                ? '移入回收站并删除'
                : '删除'
          }
          busy={confirmBusy}
          onConfirm={() => void performConfirm()}
          onCancel={() => {
            if (!confirmBusy) setConfirm(null)
          }}
        />
      )}

      {lightbox && (
        <Lightbox
          images={lightbox.images}
          index={lightbox.index}
          onIndexChange={(index) => setLightbox((previous) => (previous ? { ...previous, index } : previous))}
          onClose={() => setLightbox(null)}
          onOpenExternal={(item) => void openItemWithToast(item)}
        />
      )}

      {settingsOpen && (
        <SettingsPanel
          snapshot={settings.snapshot}
          onUpdate={handleSettingsUpdate}
          onMigrate={handleMigrate}
          onClose={onCloseSettings}
          onToast={showToast}
        />
      )}

      <DropOverlay phase={phase} />
      <Toast toast={toast} />
    </div>
  )
}
