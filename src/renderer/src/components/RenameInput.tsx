import { useEffect, useRef, type JSX } from 'react'

export interface RenameInputProps {
  value: string
  maxLength?: number
  onChange: (value: string) => void
  onCommit: () => void
  onCancel: () => void
}

/** Inline rename field used on folder and item cards. */
export function RenameInput({
  value,
  maxLength = 160,
  onChange,
  onCommit,
  onCancel
}: RenameInputProps): JSX.Element {
  const inputRef = useRef<HTMLInputElement | null>(null)
  const doneRef = useRef(false)

  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    el.select()
  }, [])

  return (
    <input
      ref={inputRef}
      className="rename-input"
      value={value}
      maxLength={maxLength}
      spellCheck={false}
      autoComplete="off"
      aria-label="重命名"
      onChange={(event) => onChange(event.target.value)}
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.key === 'Enter') {
          event.preventDefault()
          if (doneRef.current) return
          doneRef.current = true
          onCommit()
        } else if (event.key === 'Escape') {
          event.preventDefault()
          if (doneRef.current) return
          doneRef.current = true
          onCancel()
        }
      }}
      onBlur={() => {
        if (doneRef.current) return
        doneRef.current = true
        onCommit()
      }}
    />
  )
}
