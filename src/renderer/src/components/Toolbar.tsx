import type { JSX } from 'react'
import {
  ArrowUpDown,
  ChevronRight,
  FolderPlus,
  Library,
  Search,
  X
} from 'lucide-react'
import { SORT_LABELS, SORT_MODES, type FolderCrumb, type LibrarySortMode } from '../lib/libraryView'

export interface ToolbarProps {
  breadcrumbs: FolderCrumb[]
  onNavigate: (folderId: string | null) => void
  searchQuery: string
  onSearchChange: (value: string) => void
  sortMode: LibrarySortMode
  onSortChange: (mode: LibrarySortMode) => void
  onCreateFolder: () => void
  /** True while an internal card / folder drag is active. */
  dragActive: boolean
  /** Drop target key: null = none, '' = root crumb, otherwise a folder id. */
  dropTargetKey: string | null
  /** What releasing over a crumb does: move cards, copy cards, or import external content. */
  dropMode: 'move' | 'copy' | 'drop'
  disabled?: boolean
}

export function Toolbar({
  breadcrumbs,
  onNavigate,
  searchQuery,
  onSearchChange,
  sortMode,
  onSortChange,
  onCreateFolder,
  dragActive,
  dropTargetKey,
  dropMode,
  disabled = false
}: ToolbarProps): JSX.Element {
  return (
    <div className="library-toolbar">
      <nav className="breadcrumbs" aria-label="当前位置">
        {breadcrumbs.map((crumb, index) => {
          const key = crumb.id ?? ''
          const isLast = index === breadcrumbs.length - 1
          const isDropTarget = dragActive && dropTargetKey === key
          const className = [
            'crumb',
            isLast ? 'is-current' : '',
            isDropTarget ? 'is-drop-target' : ''
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <span className="crumb-segment" key={key || 'root'}>
              {index > 0 && <ChevronRight className="crumb-sep" size={13} strokeWidth={1.8} aria-hidden="true" />}
              <button
                type="button"
                className={className}
                data-drop-folder-id={key}
                aria-current={isLast ? 'location' : undefined}
                title={
                  isDropTarget
                    ? dropMode === 'copy'
                      ? '松开以复制到这里'
                      : dropMode === 'drop'
                        ? '松开以收藏到这里'
                        : '松开以移动到这里'
                    : crumb.name
                }
                onClick={() => onNavigate(crumb.id)}
              >
                {crumb.id === null && <Library size={13} strokeWidth={1.8} aria-hidden="true" />}
                <span className="crumb-label">{crumb.name}</span>
              </button>
            </span>
          )
        })}
      </nav>

      <div className="toolbar-actions no-drag">
        <label className="search-box">
          <Search size={13} strokeWidth={1.8} aria-hidden="true" />
          <input
            type="text"
            className="search-input"
            data-search-input="true"
            value={searchQuery}
            placeholder="搜索名称或扩展名…"
            spellCheck={false}
            autoComplete="off"
            aria-label="搜索收藏库"
            onChange={(event) => onSearchChange(event.target.value)}
          />
          {searchQuery.length > 0 && (
            <button
              type="button"
              className="search-clear"
              aria-label="清除搜索"
              title="清除搜索 (Esc)"
              onClick={() => onSearchChange('')}
            >
              <X size={12} strokeWidth={2} />
            </button>
          )}
        </label>

        <label className="sort-control" title="排序方式（文件夹始终排在前面）">
          <ArrowUpDown size={13} strokeWidth={1.8} aria-hidden="true" />
          <select
            className="sort-select"
            aria-label="排序方式"
            value={sortMode}
            onChange={(event) => onSortChange(event.target.value as LibrarySortMode)}
          >
            {SORT_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {SORT_LABELS[mode]}
              </option>
            ))}
          </select>
        </label>

        <button
          type="button"
          className="toolbar-button"
          onClick={onCreateFolder}
          disabled={disabled}
          title="在当前文件夹中新建文件夹"
        >
          <FolderPlus size={14} strokeWidth={1.8} aria-hidden="true" />
          <span>新建文件夹</span>
        </button>
      </div>
    </div>
  )
}
