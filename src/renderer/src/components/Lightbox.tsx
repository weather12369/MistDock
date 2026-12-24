import { useEffect, useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, ExternalLink, ImageOff, LoaderCircle, X } from 'lucide-react'
import { LIBRARY_SCHEME, formatFileSize, type LibraryItem } from '@shared/library'

export interface LightboxProps {
  /** Image items to page through (usually the same-folder images in view order). */
  images: LibraryItem[]
  index: number
  onIndexChange: (index: number) => void
  onClose: () => void
  onOpenExternal: (item: LibraryItem) => void
}

export function buildPreviewUrl(item: LibraryItem): string {
  return `${LIBRARY_SCHEME}://item/${encodeURIComponent(item.id)}?v=${item.updatedAt}`
}

/** In-app image preview: full image via mistdock://item/<id>, ←/→ page within images. */
export function Lightbox({
  images,
  index,
  onIndexChange,
  onClose,
  onOpenExternal
}: LightboxProps): JSX.Element | null {
  const item = images[index]
  const [failed, setFailed] = useState(false)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setFailed(false)
    setLoading(true)
  }, [item?.id, item?.updatedAt])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (images.length < 2) return
      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        onIndexChange((index - 1 + images.length) % images.length)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        onIndexChange((index + 1) % images.length)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [images.length, index, onIndexChange])

  if (!item) return null
  const unavailable = item.missing || failed
  const hasMultiple = images.length > 1
  // Mount inside the glass panel (not document.body) so the preview stays
  // within the interactive panel area instead of spilling into the transparent
  // shadow margin where mouse events pass through to the window below.
  const portalRoot = document.getElementById('panel-overlay-root') ?? document.body

  return createPortal(
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`图片预览：${item.name}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div className="lightbox-bar">
        <div className="lightbox-title">
          <span className="lightbox-name">{item.name}</span>
          <span className="lightbox-meta">
            {formatFileSize(item.size)}
            {hasMultiple ? ` · ${index + 1} / ${images.length}` : ''}
          </span>
        </div>
        <div className="lightbox-actions">
          <button
            type="button"
            className="lightbox-button"
            title="用默认应用打开"
            onClick={() => onOpenExternal(item)}
          >
            <ExternalLink size={14} strokeWidth={1.8} aria-hidden="true" />
            <span>默认应用打开</span>
          </button>
          <button
            type="button"
            className="lightbox-button lightbox-button--icon"
            aria-label="关闭预览"
            title="关闭预览 (Esc)"
            onClick={onClose}
          >
            <X size={16} strokeWidth={1.8} />
          </button>
        </div>
      </div>

      <div
        className="lightbox-stage"
        onMouseDown={(event) => {
          // Clicking the dark backdrop around the image closes; clicks on the
          // image, fallback card or nav buttons do not.
          if (event.target === event.currentTarget) onClose()
        }}
      >
        {hasMultiple && (
          <button
            type="button"
            className="lightbox-nav lightbox-nav--prev"
            aria-label="上一张"
            title="上一张 (←)"
            onClick={() => onIndexChange((index - 1 + images.length) % images.length)}
          >
            <ChevronLeft size={22} strokeWidth={1.8} />
          </button>
        )}

        {unavailable ? (
          <div className="lightbox-fallback" role="status">
            <ImageOff size={34} strokeWidth={1.5} aria-hidden="true" />
            <strong>{item.missing ? '原文件已被移动或删除' : '无法在应用内预览这张图片'}</strong>
            <span>
              {item.missing
                ? '文件不在原来的位置，可以重新拖入原文件或删除这条收藏。'
                : '可能是浏览器不支持的图片格式（如 HEIC），可以用系统默认应用打开。'}
            </span>
            {!item.missing && (
              <button type="button" className="btn btn--primary" onClick={() => onOpenExternal(item)}>
                用默认应用打开
              </button>
            )}
          </div>
        ) : (
          <>
            {loading && (
              <div className="lightbox-loading" role="status">
                <LoaderCircle size={26} strokeWidth={1.8} className="is-spinning" aria-hidden="true" />
              </div>
            )}
            <img
              key={`${item.id}:${item.updatedAt}`}
              className={`lightbox-image ${loading ? 'is-loading' : ''}`}
              src={buildPreviewUrl(item)}
              alt={item.name}
              draggable={false}
              decoding="async"
              onLoad={() => setLoading(false)}
              onError={() => {
                setLoading(false)
                setFailed(true)
              }}
            />
          </>
        )}

        {hasMultiple && (
          <button
            type="button"
            className="lightbox-nav lightbox-nav--next"
            aria-label="下一张"
            title="下一张 (→)"
            onClick={() => onIndexChange((index + 1) % images.length)}
          >
            <ChevronRight size={22} strokeWidth={1.8} />
          </button>
        )}
      </div>
    </div>,
    portalRoot
  )
}
