import { memo, useEffect, useState, type JSX } from 'react'
import {
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Globe,
  PenTool
} from 'lucide-react'
import { formatFileSize, type LibraryItem, type LibraryItemKind } from '@shared/library'
import { RenameInput } from './RenameInput'

export type LibraryViewMode = 'grid' | 'list'

export const KIND_LABELS: Record<LibraryItemKind, string> = {
  image: '图片',
  document: '文档',
  design: '设计文件',
  video: '视频',
  audio: '音频',
  archive: '压缩包',
  other: '文件'
}

function KindIcon({ kind, size }: { kind: LibraryItemKind; size: number }): JSX.Element {
  const props = { size, strokeWidth: 1.5, 'aria-hidden': true as const }
  switch (kind) {
    case 'image':
      return <FileImage {...props} />
    case 'document':
      return <FileText {...props} />
    case 'design':
      return <PenTool {...props} />
    case 'video':
      return <FileVideo {...props} />
    case 'audio':
      return <FileAudio {...props} />
    case 'archive':
      return <FileArchive {...props} />
    default:
      return <File {...props} />
  }
}

export interface ItemCardProps {
  item: LibraryItem
  variant: LibraryViewMode
  dragging: boolean
  selected?: boolean
  /** Shown as "位置：收藏库 / A" in flat search results. */
  locationLabel?: string | null
  renaming?: boolean
  renameValue?: string
  onRenameChange?: (value: string) => void
  onRenameCommit?: () => void
  onRenameCancel?: () => void
}

/**
 * Memoised: LibraryView re-renders for selection / drag state / toast updates,
 * and only the cards whose own props changed (selection, dragging, rename…)
 * should re-render. All callbacks passed from VirtualCollection are stable.
 */
export const ItemCard = memo(function ItemCard({
  item,
  variant,
  dragging,
  selected = false,
  locationLabel = null,
  renaming = false,
  renameValue = '',
  onRenameChange,
  onRenameCommit,
  onRenameCancel
}: ItemCardProps): JSX.Element {
  const [thumbFailed, setThumbFailed] = useState(false)

  useEffect(() => {
    setThumbFailed(false)
  }, [item.thumbUrl])

  const showThumb = !!item.thumbUrl && !thumbFailed
  const thumbnailPending = item.thumbState === 'pending' && !item.missing
  const sub = `${item.missing ? '原文件缺失 · ' : ''}${KIND_LABELS[item.kind]} · ${formatFileSize(item.size)}`
  const tooltip = [
    item.name,
    sub,
    locationLabel ? `位置：${locationLabel}` : null,
    item.sourceHost ? `来自 ${item.sourceHost}` : null,
    item.missing ? '原文件已被移动或删除，无法拖出' : null,
    '双击预览或打开 · 右键更多操作'
  ]
    .filter(Boolean)
    .join('\n')

  const className = [
    'item-card',
    `item-card--${variant}`,
    dragging ? 'is-dragging' : '',
    selected ? 'is-selected' : '',
    item.missing ? 'is-missing' : '',
    showThumb ? 'has-thumb' : 'no-thumb',
    renaming ? 'is-renaming' : ''
  ]
    .filter(Boolean)
    .join(' ')

  // Dragging is initiated by LibraryView from plain mouse events (see
  // VirtualCollection). HTML5 drag-and-drop is deliberately not used: Chromium
  // never fires `dragstart` while Shift is held, and the hold shortcut is
  // Ctrl + Shift + Space, so cards must be draggable while that chord is down.
  return (
    <article
      className={className}
      data-item-id={item.id}
      data-kind={item.kind}
      title={renaming ? undefined : tooltip}
      aria-label={item.name}
      aria-selected={selected}
    >
      <div className="item-thumb">
        {showThumb ? (
          <img
            key={item.thumbUrl ?? ''}
            src={item.thumbUrl ?? undefined}
            alt=""
            draggable={false}
            decoding="async"
            onError={() => setThumbFailed(true)}
          />
        ) : (
          <div className="item-thumb-fallback" aria-hidden="true">
            <KindIcon kind={item.kind} size={variant === 'list' ? 20 : 30} />
          </div>
        )}
        {thumbnailPending && <span className="item-thumb-shimmer" aria-hidden="true" />}
        {item.source === 'web' && (
          <span
            className="item-badge"
            title={item.sourceHost ? `来自网页：${item.sourceHost}` : '来自网页'}
            aria-hidden="true"
          >
            <Globe size={11} strokeWidth={1.8} />
          </span>
        )}
        {item.missing && <span className="item-missing">原文件缺失</span>}
      </div>
      <div className="item-meta">
        {renaming ? (
          <RenameInput
            value={renameValue}
            onChange={(value) => onRenameChange?.(value)}
            onCommit={() => onRenameCommit?.()}
            onCancel={() => onRenameCancel?.()}
          />
        ) : (
          <span className="item-name">{item.name}</span>
        )}
        <span className="item-sub" title={locationLabel ? `位置：${locationLabel}` : undefined}>
          {locationLabel ? `位置：${locationLabel}` : `${item.sourceHost ? `${item.sourceHost} · ` : ''}${sub}`}
        </span>
      </div>
    </article>
  )
})
