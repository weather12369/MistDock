import type { JSX } from 'react'
import { Download, Keyboard, Upload } from 'lucide-react'

export interface EmptyLibraryProps {
  hotkeyLabel: string
  holdMode: 'hold' | 'toggle'
  thresholdMs: number
}

export function EmptyLibrary({ hotkeyLabel, holdMode, thresholdMs }: EmptyLibraryProps): JSX.Element {
  const label = hotkeyLabel || 'Control + Shift + Space'
  const heroCopy =
    holdMode === 'hold'
      ? `把图片或文件直接拖到这里，支持从资源管理器和浏览器拖入；按住 ${label} 呼出，松开即隐藏。`
      : `把图片或文件直接拖到这里，支持从资源管理器和浏览器拖入；按 ${label} 显示，再按一次或 Esc 收起。`

  return (
    <div className="empty-stage">
      <div className="hero" aria-hidden="true">
        <div className="hero-glow" />
        <div className="hero-card hero-card--back" />
        <div className="hero-card hero-card--front">
          <svg className="hero-star" viewBox="0 0 32 32">
            <path d="M16 3.2c.75 6.8 3.85 9.9 10.65 10.65C19.85 14.6 16.75 17.7 16 24.5c-.75-6.8-3.85-9.9-10.65-10.65C12.15 13.1 15.25 10 16 3.2Z" />
            <circle cx="25.2" cy="24.4" r="1.55" />
          </svg>
        </div>
      </div>

      <h1 className="hero-title">把灵感停靠在这里</h1>
      <p className="hero-copy">{heroCopy}</p>
      <p className="hero-note">
        拖入的图片与文件会留在收藏库中，下次呼出仍在；按住卡片即可把它们拖进 Figma、AI 工具、浏览器或文件夹。
      </p>

      <div className="feature-row">
        <span className="feature-chip">
          <Upload size={14} strokeWidth={1.6} aria-hidden="true" />
          拖入文件 · 浏览器图片
        </span>
        <span className="feature-chip">
          <Download size={14} strokeWidth={1.6} aria-hidden="true" />
          拖出到 Figma · AI · 浏览器
        </span>
        <span className="feature-chip">
          <Keyboard size={14} strokeWidth={1.6} aria-hidden="true" />
          {holdMode === 'hold' ? `长按 ${thresholdMs}ms 触发` : '切换模式呼出'}
        </span>
      </div>
    </div>
  )
}
