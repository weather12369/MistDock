import type { JSX } from 'react'
import { Download, LoaderCircle } from 'lucide-react'
import type { DropPhase } from '../hooks/useExternalDrop'

export function DropOverlay({ phase }: { phase: DropPhase }): JSX.Element | null {
  if (phase === 'idle') return null
  const processing = phase === 'processing'
  return (
    <div
      className={`drop-overlay ${processing ? 'is-processing' : ''}`}
      role="status"
      aria-live="polite"
      aria-label={processing ? '正在收藏' : '松开以收藏'}
    >
      <div className="drop-overlay-card">
        <span className="drop-overlay-icon" aria-hidden="true">
          {processing ? (
            <LoaderCircle size={26} strokeWidth={1.8} className="is-spinning" />
          ) : (
            <Download size={26} strokeWidth={1.7} />
          )}
        </span>
        <span className="drop-overlay-title">{processing ? '正在收藏…' : '松开以收藏'}</span>
        <span className="drop-overlay-sub">
          {processing ? '正在保存图片或文件到收藏库' : '图片与文件会停靠在这里，可随时拖出使用'}
        </span>
      </div>
    </div>
  )
}
