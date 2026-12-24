import { memo, type JSX } from 'react'
import { Folder } from 'lucide-react'
import type { LibraryFolder } from '@shared/library'
import { RenameInput } from './RenameInput'
import type { LibraryViewMode } from './ItemCard'

export interface FolderCardProps {
  folder: LibraryFolder
  variant: LibraryViewMode
  childFolderCount: number
  itemCount: number
  /** Shown as "位置：收藏库 / A" in flat search results. */
  locationLabel?: string | null
  dragging?: boolean
  /** Highlighted as the drop target of an internal drag or external drop. */
  dropTarget?: boolean
  /** Hint shown on the highlighted card, e.g. "移动到此文件夹". */
  dropLabel?: string | null
  renaming?: boolean
  renameValue?: string
  onRenameChange?: (value: string) => void
  onRenameCommit?: () => void
  onRenameCancel?: () => void
}

/** Memoised like ItemCard: only cards whose own props changed re-render. */
export const FolderCard = memo(function FolderCard({
  folder,
  variant,
  childFolderCount,
  itemCount,
  locationLabel = null,
  dragging = false,
  dropTarget = false,
  dropLabel = null,
  renaming = false,
  renameValue = '',
  onRenameChange,
  onRenameCommit,
  onRenameCancel
}: FolderCardProps): JSX.Element {
  const counts = [childFolderCount > 0 ? `${childFolderCount} 个文件夹` : null, `${itemCount} 项`]
    .filter(Boolean)
    .join(' · ')
  const tooltip = [
    folder.name,
    counts,
    locationLabel ? `位置：${locationLabel}` : null,
    '双击打开 · 拖到其他文件夹或面包屑上移动 · 右键更多操作'
  ]
    .filter(Boolean)
    .join('\n')

  const className = [
    'item-card',
    'item-card--folder',
    `item-card--${variant}`,
    dragging ? 'is-dragging' : '',
    dropTarget ? 'is-drop-target' : '',
    renaming ? 'is-renaming' : ''
  ]
    .filter(Boolean)
    .join(' ')

  return (
    <article
      className={className}
      data-folder-id={folder.id}
      title={renaming ? undefined : tooltip}
      aria-label={`文件夹 ${folder.name}`}
    >
      <div className="item-thumb">
        <div className="item-thumb-fallback folder-glyph" aria-hidden="true">
          <Folder size={variant === 'list' ? 22 : 34} strokeWidth={1.6} />
        </div>
        {dropTarget && dropLabel && (
          <span className="folder-drop-hint" aria-hidden="true">
            {dropLabel}
          </span>
        )}
      </div>
      <div className="item-meta">
        {renaming ? (
          <RenameInput
            value={renameValue}
            maxLength={60}
            onChange={(value) => onRenameChange?.(value)}
            onCommit={() => onRenameCommit?.()}
            onCancel={() => onRenameCancel?.()}
          />
        ) : (
          <span className="item-name">{folder.name}</span>
        )}
        <span className="item-sub" title={locationLabel ? `位置：${locationLabel}` : undefined}>
          {locationLabel ? `位置：${locationLabel}` : counts}
        </span>
      </div>
    </article>
  )
})
