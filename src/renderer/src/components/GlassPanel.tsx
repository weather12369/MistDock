import type { JSX, ReactNode } from 'react'
import { motion, type Variants } from 'framer-motion'
import { LayoutGrid, List, Pin, Settings as SettingsIcon, X } from 'lucide-react'
import type { AppInfo, HoldMode } from '@shared/types'
import { useBackdropCapture } from '../hooks/useBackdropCapture'
import type { LibraryViewMode } from './ItemCard'
import { BrandMark } from './BrandMark'
import { ResizeHandles } from './ResizeHandles'

export interface GlassPanelProps {
  info: AppInfo | null
  pinned: boolean
  hotkeyLabel: string
  hotkeyRegistered: boolean
  hotkeyError: string | null
  holdMode: HoldMode
  thresholdMs: number
  /** Current blur-strength setting (px); picks the backdrop capture profile. */
  blurStrength: number
  reducedMotion: boolean
  itemCount: number
  viewMode: LibraryViewMode
  settingsOpen: boolean
  externalDragActive: boolean
  onViewModeChange: (mode: LibraryViewMode) => void
  onToggleSettings: () => void
  onTogglePin: () => void
  onClose: () => void
  children?: ReactNode
}

const GLASS_LABELS: Record<AppInfo['glassMode'], string> = {
  'backdrop-glass': '液态玻璃',
  'transparent-acrylic': 'Acrylic 玻璃',
  'native-acrylic': '原生 Acrylic',
  'css-fallback': '半透明回退'
}

export function GlassPanel({
  info,
  pinned,
  hotkeyLabel,
  hotkeyRegistered,
  hotkeyError,
  holdMode,
  blurStrength,
  reducedMotion,
  itemCount,
  viewMode,
  settingsOpen,
  externalDragActive,
  onViewModeChange,
  onToggleSettings,
  onTogglePin,
  onClose,
  children
}: GlassPanelProps): JSX.Element {
  const label = hotkeyLabel || info?.hotkeyLabel || 'Control + Shift + Space'
  const isHold = holdMode === 'hold'
  const hotkeyFailed = !hotkeyRegistered

  const captureEnabled = info?.glassMode === 'backdrop-glass'
  const backdrop = useBackdropCapture({
    enabled: captureEnabled,
    padding: info?.padding ?? 0,
    blurStrength
  })
  // Plain translucent panel when capture is unavailable/failed or when the
  // css-fallback mode was forced.
  const fallbackGlass =
    info?.glassMode === 'css-fallback' || (captureEnabled && backdrop.failed && !backdrop.live)
  const glassLabel = captureEnabled
    ? backdrop.failed && !backdrop.live
      ? GLASS_LABELS['css-fallback']
      : GLASS_LABELS['backdrop-glass']
    : info
      ? GLASS_LABELS[info.glassMode]
      : '玻璃窗口'

  const enterTransition = reducedMotion
    ? { duration: 0.01 }
    : { type: 'spring' as const, stiffness: 820, damping: 48, mass: 0.6 }
  const exitTransition = reducedMotion
    ? { duration: 0.01 }
    : { duration: 0.18, ease: [0.32, 0, 0.67, 1] as const }
  const blur = (value: string): string => (reducedMotion ? 'blur(0px)' : value)

  const panelVariants: Variants = {
    hidden: { opacity: 0, scale: 0.92, filter: blur('blur(10px)') },
    visible: { opacity: 1, scale: 1, filter: 'blur(0px)', transition: enterTransition },
    exit: { opacity: 0, scale: 0.92, filter: blur('blur(8px)'), transition: exitTransition }
  }

  let statusTone: 'ok' | 'warn' = 'ok'
  let statusText = '准备就绪'
  if (hotkeyFailed) {
    statusTone = 'warn'
    statusText = '全局快捷键注册失败，请在设置中更换快捷键'
  } else if (holdMode === 'toggle') {
    statusTone = 'warn'
    statusText = '切换模式：再按一次或 Esc 收起（当前无法轮询松开）'
  } else {
    statusText = '按住呼出 · 松开隐藏 · 物理按键轮询正常'
  }
  const statusTitle = hotkeyError ?? info?.hotkeyError ?? info?.pollingError ?? undefined

  const pillPrefix = isHold ? '长按' : '按'

  return (
    <motion.div
      className={`glass-panel${fallbackGlass ? ' is-fallback' : ''}`}
      role="dialog"
      aria-label="MistDock 灵感收藏夹"
      variants={panelVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      {captureEnabled && (
        <video
          ref={backdrop.videoRef}
          className={`glass-backdrop${backdrop.live ? ' is-live' : ''}`}
          style={backdrop.videoStyle}
          muted
          playsInline
          autoPlay
          disablePictureInPicture
          aria-hidden="true"
          tabIndex={-1}
        />
      )}
      {captureEnabled && <div ref={backdrop.padRef} className="glass-cursor-pad" aria-hidden="true" />}
      <div className="glass-tint" aria-hidden="true" />
      <div className="glass-noise" aria-hidden="true" />
      <div className="glass-sheen" aria-hidden="true" />

      <div className="panel-content">
        <header className={`top-bar ${externalDragActive ? 'no-drag' : 'drag-region'}`}>
          <div className="brand">
            <BrandMark />
            <span className="brand-name">MistDock</span>
            <span className="brand-badge">阶段 5</span>
            {itemCount > 0 && <span className="count-pill">{itemCount} 项</span>}
          </div>

          <div className="top-actions no-drag">
            {itemCount > 0 && (
              <div className="view-toggle" role="group" aria-label="视图切换">
                <button
                  type="button"
                  className={`icon-button ${viewMode === 'grid' ? 'is-active' : ''}`}
                  onClick={() => onViewModeChange('grid')}
                  aria-label="网格视图"
                  aria-pressed={viewMode === 'grid'}
                  title="网格视图"
                >
                  <LayoutGrid size={15} strokeWidth={1.7} />
                </button>
                <button
                  type="button"
                  className={`icon-button ${viewMode === 'list' ? 'is-active' : ''}`}
                  onClick={() => onViewModeChange('list')}
                  aria-label="列表视图"
                  aria-pressed={viewMode === 'list'}
                  title="列表视图"
                >
                  <List size={16} strokeWidth={1.7} />
                </button>
              </div>
            )}
            <div
              className={`hotkey-pill ${isHold && !hotkeyFailed ? 'is-hold' : 'is-fallback'}`}
              title={
                hotkeyFailed
                  ? '全局快捷键未能注册'
                  : isHold
                    ? '长按呼出，松开隐藏；点击图钉可固定窗口'
                    : '当前为切换模式'
              }
            >
              <span className="hotkey-dot" aria-hidden="true" />
              <span>
                {pillPrefix} {label}
              </span>
            </div>
            <button
              type="button"
              className={`icon-button ${settingsOpen ? 'is-active' : ''}`}
              onClick={onToggleSettings}
              aria-label={settingsOpen ? '关闭设置' : '打开设置'}
              aria-pressed={settingsOpen}
              title={settingsOpen ? '返回收藏库' : '设置'}
            >
              <SettingsIcon size={15} strokeWidth={1.7} />
            </button>
            <button
              type="button"
              className={`icon-button ${pinned ? 'is-active' : ''}`}
              onClick={onTogglePin}
              aria-label={pinned ? '取消固定窗口' : '固定窗口'}
              aria-pressed={pinned}
              title={pinned ? '取消固定（Esc 或点击外部关闭）' : '固定窗口（松开快捷键也不隐藏）'}
            >
              <Pin size={15} strokeWidth={1.7} fill={pinned ? 'currentColor' : 'none'} />
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={onClose}
              aria-label="关闭窗口"
              title="关闭 (Esc)"
            >
              <X size={16} strokeWidth={1.7} />
            </button>
          </div>
        </header>

        <main className="library-stage">{children}</main>

        <footer className="status-line">
          <div className="status-left" title={statusTitle}>
            <span className={`status-dot status-dot--${statusTone}`} aria-hidden="true" />
            <span className="status-text">{statusText}</span>
          </div>
          <div className="status-right">
            <span>{glassLabel}</span>
            <span className="status-separator" aria-hidden="true" />
            <span>Esc 收起</span>
          </div>
        </footer>
      </div>

      <ResizeHandles />
      {/* In-panel portal target for modal overlays (image preview): clipped to
          the panel's rounded bounds and stacking above the resize handles. */}
      <div id="panel-overlay-root" className="panel-overlay-root" />
    </motion.div>
  )
}
