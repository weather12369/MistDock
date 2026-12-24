import type { JSX } from 'react'

export type ToastTone = 'ok' | 'info' | 'warn'

export interface ToastState {
  id: number
  tone: ToastTone
  text: string
}

export function Toast({ toast }: { toast: ToastState | null }): JSX.Element | null {
  if (!toast) return null
  return (
    <div
      key={toast.id}
      className={`toast toast--${toast.tone}`}
      role="status"
      aria-live="polite"
    >
      <span className="toast-dot" aria-hidden="true" />
      <span className="toast-text">{toast.text}</span>
    </div>
  )
}
