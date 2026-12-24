import { useEffect, useLayoutEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface MenuAction {
  id: string
  label: string
  icon?: ReactNode
  hint?: string
  danger?: boolean
  disabled?: boolean
  /** Indentation level for folder pickers. */
  indent?: number
  onSelect: () => void
}

export interface MenuSeparator {
  id: string
  separator: true
}

export type MenuEntry = MenuAction | MenuSeparator

export interface ContextMenuProps {
  x: number
  y: number
  title?: string
  entries: MenuEntry[]
  onClose: () => void
}

function isSeparator(entry: MenuEntry): entry is MenuSeparator {
  return 'separator' in entry && entry.separator === true
}

export function ContextMenu({ x, y, title, entries, onClose }: ContextMenuProps): JSX.Element {
  const menuRef = useRef<HTMLDivElement | null>(null)
  const [position, setPosition] = useState({ left: x, top: y })

  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const margin = 8
    const left = Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin))
    const top = Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin))
    setPosition({ left, top })
  }, [x, y, entries.length])

  useEffect(() => {
    const onPointerDown = (event: MouseEvent): void => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) {
        return
      }
      onClose()
    }
    const onScroll = (): void => onClose()
    const onResize = (): void => onClose()
    window.addEventListener('mousedown', onPointerDown, true)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', onClose)
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', onClose)
      window.removeEventListener('resize', onResize)
    }
  }, [onClose])

  return createPortal(
    <div
      ref={menuRef}
      className="context-menu"
      role="menu"
      aria-label={title ?? '操作菜单'}
      style={{ left: position.left, top: position.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {title && <div className="context-menu-title">{title}</div>}
      {entries.map((entry) =>
        isSeparator(entry) ? (
          <div key={entry.id} className="context-menu-sep" role="separator" />
        ) : (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className={`context-menu-item ${entry.danger ? 'is-danger' : ''}`}
            disabled={entry.disabled}
            title={entry.hint}
            style={entry.indent ? { paddingLeft: 10 + entry.indent * 14 } : undefined}
            onClick={() => {
              if (entry.disabled) return
              onClose()
              entry.onSelect()
            }}
          >
            <span className="context-menu-icon" aria-hidden="true">
              {entry.icon}
            </span>
            <span className="context-menu-label">{entry.label}</span>
            {entry.hint && <span className="context-menu-hint">{entry.hint}</span>}
          </button>
        )
      )}
    </div>,
    document.body
  )
}
