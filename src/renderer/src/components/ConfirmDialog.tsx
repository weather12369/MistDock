import { useEffect, useRef, type JSX, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export interface ConfirmDialogProps {
  title: string
  description?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  tone?: 'danger' | 'default'
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Modal confirmation used for folder deletion and destructive item deletes. */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  cancelLabel = '取消',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps): JSX.Element {
  const cancelRef = useRef<HTMLButtonElement | null>(null)
  const confirmRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    // Destructive actions start with focus on the safe choice.
    const target = tone === 'danger' ? cancelRef.current : confirmRef.current
    target?.focus()
  }, [tone])

  return createPortal(
    <div
      className="dialog-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
    >
      <div className="dialog-card" role="alertdialog" aria-modal="true" aria-label={title}>
        <h2 className="dialog-title">{title}</h2>
        {description && <div className="dialog-body">{description}</div>}
        <div className="dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn btn--ghost"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className={`btn ${tone === 'danger' ? 'btn--danger' : 'btn--primary'}`}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  )
}
