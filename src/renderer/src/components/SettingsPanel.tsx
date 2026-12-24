import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type JSX,
  type ReactNode
} from 'react'
import {
  Check,
  FolderInput,
  Keyboard,
  LoaderCircle,
  Monitor,
  Palette,
  Settings2,
  Sparkles,
  X
} from 'lucide-react'
import {
  MAX_BLUR_STRENGTH,
  MAX_GLASS_OPACITY,
  MAX_HOLD_THRESHOLD_MS,
  MAX_PANEL_RADIUS,
  MIN_BLUR_STRENGTH,
  MIN_GLASS_OPACITY,
  MIN_HOLD_THRESHOLD_MS,
  MIN_PANEL_HEIGHT,
  MIN_PANEL_RADIUS,
  MIN_PANEL_WIDTH
} from '@shared/constants'
import { formatShortcutLabel, parseShortcut, validateHoldShortcut } from '@shared/shortcut'
import type {
  HotkeyState,
  SettingsPatch,
  SettingsSnapshot,
  SettingsUpdateResult
} from '@shared/types'
import type { ToastTone } from './Toast'

export interface SettingsPanelProps {
  snapshot: SettingsSnapshot | null
  onUpdate: (patch: SettingsPatch) => Promise<SettingsUpdateResult>
  /** Opens the folder picker and migrates the library. */
  onMigrate: () => Promise<void>
  onClose: () => void
  onToast: (tone: ToastTone, text: string) => void
}

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph', 'CapsLock'])

const CODE_TO_KEY: Record<string, string> = {
  Space: 'Space',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`'
}

/** Builds an Electron-style accelerator from a keyboard event, or null. */
export function acceleratorFromKeyEvent(event: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null
  let key: string | null = null
  const code = event.code
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3)
  else if (/^Digit[0-9]$/.test(code)) key = code.slice(5)
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) key = code
  else if (Object.hasOwn(CODE_TO_KEY, code)) key = CODE_TO_KEY[code]
  else {
    switch (event.key) {
      case 'Enter':
      case 'Tab':
      case 'Backspace':
      case 'Delete':
      case 'Insert':
      case 'Home':
      case 'End':
      case 'PageUp':
      case 'PageDown':
        key = event.key
        break
      case 'ArrowUp':
        key = 'Up'
        break
      case 'ArrowDown':
        key = 'Down'
        break
      case 'ArrowLeft':
        key = 'Left'
        break
      case 'ArrowRight':
        key = 'Right'
        break
      default:
        key = null
    }
  }
  if (!key) return null
  const modifiers: string[] = []
  if (event.ctrlKey) modifiers.push('Control')
  if (event.altKey) modifiers.push('Alt')
  if (event.shiftKey) modifiers.push('Shift')
  if (event.metaKey) modifiers.push('Super')
  if (modifiers.length === 0) return null
  return [...modifiers, key].join('+')
}

function Switch({
  checked,
  disabled = false,
  label,
  onChange
}: {
  checked: boolean
  disabled?: boolean
  label: string
  onChange: (next: boolean) => void
}): JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch-thumb" aria-hidden="true" />
    </button>
  )
}

function SliderField({
  label,
  value,
  min,
  max,
  step,
  format,
  onCommit
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  format: (value: number) => string
  onCommit: (value: number) => void
}): JSX.Element {
  const [local, setLocal] = useState(value)
  const draggingRef = useRef(false)

  useEffect(() => {
    if (!draggingRef.current) setLocal(value)
  }, [value])

  const commit = (next: number): void => {
    if (!draggingRef.current) return
    draggingRef.current = false
    if (next !== value) onCommit(next)
  }

  return (
    <label className="setting-slider">
      <span className="setting-slider-head">
        <span className="setting-label">{label}</span>
        <span className="setting-value">{format(local)}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={local}
        aria-label={label}
        onPointerDown={() => {
          draggingRef.current = true
        }}
        onChange={(event) => {
          const next = Number(event.target.value)
          draggingRef.current = true
          setLocal(next)
          // Keyboard arrow keys fire change without a pointer release.
          if (document.activeElement === event.currentTarget && event.nativeEvent instanceof KeyboardEvent) {
            draggingRef.current = true
          }
        }}
        onPointerUp={(event) => commit(Number((event.target as HTMLInputElement).value))}
        onKeyUp={(event) => {
          if (event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End' || event.key === 'PageUp' || event.key === 'PageDown') {
            commit(Number((event.target as HTMLInputElement).value))
          }
        }}
        onBlur={(event) => commit(Number((event.target as HTMLInputElement).value))}
      />
    </label>
  )
}

function SizeInput({
  label,
  value,
  min,
  onCommit
}: {
  label: string
  value: number
  min: number
  onCommit: (value: number) => void
}): JSX.Element {
  const [text, setText] = useState(String(value))
  useEffect(() => {
    setText(String(value))
  }, [value])

  const commitText = (): void => {
    const parsed = Number(text)
    if (!Number.isFinite(parsed) || Math.round(parsed) === value) {
      setText(String(value))
      return
    }
    onCommit(Math.round(parsed))
  }

  return (
    <div className="size-input">
      <button type="button" className="size-step" aria-label={`${label}减小`} onClick={() => onCommit(value - 40)}>
        −
      </button>
      <label className="size-field">
        <input
          type="text"
          inputMode="numeric"
          aria-label={label}
          value={text}
          onChange={(event) => setText(event.target.value.replace(/[^\d]/g, '').slice(0, 4))}
          onBlur={commitText}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            }
          }}
        />
        <span className="size-unit">px</span>
      </label>
      <button type="button" className="size-step" aria-label={`${label}增大`} onClick={() => onCommit(value + 40)}>
        +
      </button>
      <span className="size-hint">最小 {min} px</span>
    </div>
  )
}

function Section({
  icon,
  title,
  children
}: {
  icon: ReactNode
  title: string
  children: ReactNode
}): JSX.Element {
  return (
    <section className="settings-section">
      <header className="settings-section-head">
        <span className="settings-section-icon" aria-hidden="true">
          {icon}
        </span>
        <h3>{title}</h3>
      </header>
      <div className="settings-card">{children}</div>
    </section>
  )
}

export function SettingsPanel({
  snapshot,
  onUpdate,
  onMigrate,
  onClose,
  onToast
}: SettingsPanelProps): JSX.Element {
  const [recording, setRecording] = useState(false)
  const [recordError, setRecordError] = useState<string | null>(null)
  const [migrating, setMigrating] = useState(false)
  const recordButtonRef = useRef<HTMLButtonElement | null>(null)
  const busyRef = useRef(false)

  const apply = useCallback(
    async (patch: SettingsPatch, okText?: string): Promise<boolean> => {
      const result = await onUpdate(patch)
      if (!result.ok) {
        onToast('warn', result.error ?? '保存设置失败')
        return false
      }
      if (okText) onToast('ok', okText)
      return true
    },
    [onToast, onUpdate]
  )

  // ---- hotkey recording ---------------------------------------------------
  const onUpdateRef = useRef(onUpdate)
  onUpdateRef.current = onUpdate
  const onToastRef = useRef(onToast)
  onToastRef.current = onToast

  useEffect(() => {
    if (!recording) return
    recordButtonRef.current?.focus()
    const stop = (): void => {
      setRecording(false)
      setRecordError(null)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      if (
        event.key === 'Escape' &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.metaKey
      ) {
        stop()
        return
      }
      if (MODIFIER_KEYS.has(event.key)) return
      const raw = acceleratorFromKeyEvent(event)
      if (!raw) {
        if (event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) {
          setRecordError('这个按键不能作为全局快捷键，请换一个')
        } else {
          setRecordError('请同时按下至少一个修饰键（Ctrl / Alt / Shift / Win）和一个普通按键')
        }
        return
      }
      let accelerator: string
      let label: string
      try {
        const spec = parseShortcut(raw)
        const invalid = validateHoldShortcut(spec)
        if (invalid) {
          setRecordError(invalid)
          return
        }
        accelerator = spec.accelerator
        label = formatShortcutLabel(spec)
      } catch (error) {
        setRecordError(error instanceof Error ? error.message : '快捷键格式无效')
        return
      }
      if (busyRef.current) return
      busyRef.current = true
      setRecordError(null)
      void onUpdateRef.current({ hotkey: accelerator }).then((result) => {
        busyRef.current = false
        if (result.ok) {
          stop()
          onToastRef.current('ok', `快捷键已更新为 ${label}`)
        } else {
          const message = result.error ?? '快捷键注册失败'
          stop()
          onToastRef.current('warn', message)
        }
      })
    }
    const onKeyUp = (event: KeyboardEvent): void => {
      event.preventDefault()
      event.stopPropagation()
    }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
    }
  }, [recording])

  // Stop recording if the panel is closed while listening.
  useEffect(() => () => setRecording(false), [])

  const config = snapshot?.config
  const hotkey: HotkeyState | null = snapshot?.hotkey ?? null
  const loginItem = snapshot?.loginItem ?? null
  const library = snapshot?.library ?? null

  const handleMigrate = async (): Promise<void> => {
    if (migrating) return
    setMigrating(true)
    try {
      await onMigrate()
    } finally {
      setMigrating(false)
    }
  }

  return (
    <div className="settings-panel" role="region" aria-label="设置">
      <div className="settings-scroll">
        <div className="settings-header">
          <div className="settings-heading">
            <span className="settings-heading-icon" aria-hidden="true">
              <Settings2 size={16} strokeWidth={1.8} />
            </span>
            <div>
              <h2>设置</h2>
              <p>所有更改立即生效并保存到配置文件</p>
            </div>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="关闭设置" title="返回收藏库 (Esc)">
            <X size={16} strokeWidth={1.7} />
          </button>
        </div>

        {!config || !hotkey || !loginItem || !library ? (
          <div className="settings-loading">
            <LoaderCircle size={20} strokeWidth={1.8} className="is-spinning" aria-hidden="true" />
            <span>正在读取设置…</span>
          </div>
        ) : (
          <>
            <Section icon={<Keyboard size={15} strokeWidth={1.8} />} title="快捷键与呼出">
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">全局快捷键</span>
                  <span className="setting-desc">
                    按住呼出面板，松开自动隐藏。更改后立即重新注册，与其他程序冲突时会保留原快捷键。
                  </span>
                  <span className={`setting-status ${hotkey.registered ? 'is-ok' : 'is-warn'}`}>
                    {hotkey.registered
                      ? `已生效：长按 ${hotkey.label}`
                      : `未生效：${hotkey.error ?? hotkey.label}`}
                  </span>
                  {recordError && <span className="setting-status is-warn">{recordError}</span>}
                </div>
                <div className="setting-control setting-control--hotkey">
                  <span className="kbd-pill">{hotkey.label}</span>
                  <button
                    ref={recordButtonRef}
                    type="button"
                    data-esc-own={recording ? 'true' : undefined}
                    className={`btn ${recording ? 'btn--primary is-recording' : 'btn--ghost'}`}
                    onClick={() => {
                      setRecordError(null)
                      setRecording((value) => !value)
                    }}
                  >
                    {recording ? '请按下新快捷键…' : '重新录制'}
                  </button>
                </div>
              </div>
              {recording && (
                <p className="setting-note">
                  按住修饰键（Ctrl / Alt / Shift / Win）再按一个普通按键；Esc 取消录制。请先松开当前正在使用的快捷键，避免它在录制过程中触发面板。
                </p>
              )}
              <div className="setting-divider" />
              <SliderField
                label="长按阈值"
                value={config.holdThresholdMs}
                min={MIN_HOLD_THRESHOLD_MS}
                max={MAX_HOLD_THRESHOLD_MS}
                step={10}
                format={(value) => `${value} ms`}
                onCommit={(value) => void apply({ holdThresholdMs: value })}
              />
              <p className="setting-note">
                按住快捷键超过这个时长才会呼出面板，防止误触。{hotkey.holdMode === 'toggle' ? '当前为切换模式（无法轮询松开），阈值只影响呼出前的延迟。' : ''}
              </p>
            </Section>

            <Section icon={<Palette size={15} strokeWidth={1.8} />} title="窗口与外观">
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">窗口尺寸</span>
                  <span className="setting-desc">修改后立即生效；也可以直接拖动面板边缘调整。</span>
                </div>
                <div className="setting-control setting-control--size">
                  <div className="size-row">
                    <span className="size-tag">宽</span>
                    <SizeInput
                      label="窗口宽度"
                      value={config.window.width}
                      min={MIN_PANEL_WIDTH}
                      onCommit={(value) => void apply({ window: { width: value } })}
                    />
                  </div>
                  <div className="size-row">
                    <span className="size-tag">高</span>
                    <SizeInput
                      label="窗口高度"
                      value={config.window.height}
                      min={MIN_PANEL_HEIGHT}
                      onCommit={(value) => void apply({ window: { height: value } })}
                    />
                  </div>
                </div>
              </div>
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">显示位置</span>
                  <span className="setting-desc">
                    「跟随光标」会在鼠标所在屏幕上次的位置弹出；「记住上次位置」始终在最后使用的位置弹出。
                  </span>
                </div>
                <div className="segmented" role="radiogroup" aria-label="显示位置">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={config.window.positionMode === 'cursor'}
                    className={`segmented-item ${config.window.positionMode === 'cursor' ? 'is-active' : ''}`}
                    onClick={() => {
                      if (config.window.positionMode !== 'cursor') void apply({ window: { positionMode: 'cursor' } })
                    }}
                  >
                    跟随光标
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={config.window.positionMode === 'last'}
                    className={`segmented-item ${config.window.positionMode === 'last' ? 'is-active' : ''}`}
                    onClick={() => {
                      if (config.window.positionMode !== 'last') void apply({ window: { positionMode: 'last' } })
                    }}
                  >
                    记住上次位置
                  </button>
                </div>
              </div>
              <div className="setting-divider" />
              <SliderField
                label="圆角"
                value={config.appearance.radius}
                min={MIN_PANEL_RADIUS}
                max={MAX_PANEL_RADIUS}
                step={1}
                format={(value) => `${value} px`}
                onCommit={(value) => void apply({ appearance: { radius: value } })}
              />
              <SliderField
                label="透明度"
                value={config.appearance.opacity}
                min={MIN_GLASS_OPACITY}
                max={MAX_GLASS_OPACITY}
                step={0.05}
                format={(value) => `${Math.round(value * 100)}%`}
                onCommit={(value) => void apply({ appearance: { opacity: Math.round(value * 100) / 100 } })}
              />
              <SliderField
                label="模糊强度"
                value={config.appearance.blurStrength}
                min={MIN_BLUR_STRENGTH}
                max={MAX_BLUR_STRENGTH}
                step={1}
                format={(value) => (value === 0 ? '关闭' : `${value} px`)}
                onCommit={(value) => void apply({ appearance: { blurStrength: value } })}
              />
              <p className="setting-note">
                液态玻璃会实时采样并模糊面板背后的桌面：圆角按此数值裁切，透明度越低越通透、越高越厚实，模糊强度控制背后画面的柔和程度。
              </p>
            </Section>

            <Section icon={<Sparkles size={15} strokeWidth={1.8} />} title="行为">
              <div className="setting-row setting-row--compact">
                <div className="setting-text">
                  <span className="setting-label">空格拖动快速收藏</span>
                  <span className="setting-desc">
                    在资源管理器或桌面先按住空格再拖动文件，光标处弹出圆盘，拖到文件夹扇区松手直接入库；停在带子文件夹的扇区上会展开外圈子文件夹。关闭后不运行全局键鼠钩子。
                  </span>
                </div>
                <Switch
                  label="空格拖动快速收藏"
                  checked={config.behavior.quickCollect}
                  onChange={(next) =>
                    void apply(
                      { behavior: { quickCollect: next } },
                      next ? '已开启：空格拖动快速收藏' : '已关闭：空格拖动快速收藏'
                    )
                  }
                />
              </div>
              <div className="setting-divider" />
              <div className="setting-row setting-row--compact">
                <div className="setting-text">
                  <span className="setting-label">按 Esc 隐藏面板</span>
                  <span className="setting-desc">关闭后 Esc 不再收起面板（搜索框内仍会先清除搜索词）。</span>
                </div>
                <Switch
                  label="按 Esc 隐藏面板"
                  checked={config.behavior.hideOnEscape}
                  onChange={(next) => void apply({ behavior: { hideOnEscape: next } }, next ? '已开启：Esc 隐藏面板' : '已关闭：Esc 不再隐藏面板')}
                />
              </div>
              <div className="setting-divider" />
              <div className="setting-row setting-row--compact">
                <div className="setting-text">
                  <span className="setting-label">点击面板外部时隐藏</span>
                  <span className="setting-desc">
                    长按呼出期间由松开快捷键控制隐藏（方便拖拽）；固定窗口后点击外部会按此设置收起。
                  </span>
                </div>
                <Switch
                  label="点击面板外部时隐藏"
                  checked={config.behavior.hideOnClickOutside}
                  onChange={(next) => void apply({ behavior: { hideOnClickOutside: next } }, next ? '已开启：点击外部隐藏' : '已关闭：点击外部不隐藏')}
                />
              </div>
              <div className="setting-divider" />
              <div className="setting-row setting-row--compact">
                <div className="setting-text">
                  <span className="setting-label">开机启动</span>
                  {loginItem.note && <span className="setting-desc">{loginItem.note}</span>}
                  {!loginItem.supported && <span className="setting-status is-warn">当前系统无法读取开机启动状态</span>}
                </div>
                <Switch
                  label="开机启动"
                  checked={loginItem.enabled}
                  disabled={!loginItem.supported}
                  onChange={(next) => void apply({ behavior: { launchAtLogin: next } }, next ? '已开启开机启动' : '已关闭开机启动')}
                />
              </div>
            </Section>

            <Section icon={<FolderInput size={15} strokeWidth={1.8} />} title="存储与收藏库">
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">新拖入文件的存储模式</span>
                  <span className="setting-desc">只影响之后拖入的文件；已经收藏的内容保持原有方式。</span>
                </div>
              </div>
              <div className="radio-cards" role="radiogroup" aria-label="存储模式">
                <button
                  type="button"
                  role="radio"
                  aria-checked={config.storage.mode === 'reference'}
                  className={`radio-card ${config.storage.mode === 'reference' ? 'is-active' : ''}`}
                  onClick={() => {
                    if (config.storage.mode !== 'reference') {
                      void apply({ storage: { mode: 'reference' } }, '已切换为引用模式（对之后的拖入生效）')
                    }
                  }}
                >
                  <span className="radio-card-icon" aria-hidden="true">
                    {config.storage.mode === 'reference' ? <Check size={14} strokeWidth={2.2} /> : null}
                  </span>
                  <span className="radio-card-text">
                    <strong>引用模式</strong>
                    <span>只记录文件路径，不复制文件，最省空间。原文件被移动或删除后，卡片会标记「原文件缺失」。</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={config.storage.mode === 'copy'}
                  className={`radio-card ${config.storage.mode === 'copy' ? 'is-active' : ''}`}
                  onClick={() => {
                    if (config.storage.mode !== 'copy') {
                      void apply({ storage: { mode: 'copy' } }, '已切换为复制模式（对之后的拖入生效）')
                    }
                  }}
                >
                  <span className="radio-card-icon" aria-hidden="true">
                    {config.storage.mode === 'copy' ? <Check size={14} strokeWidth={2.2} /> : null}
                  </span>
                  <span className="radio-card-text">
                    <strong>复制模式</strong>
                    <span>把文件复制进收藏库，原文件移走后依然可用；会占用额外的磁盘空间（单文件上限 2 GB）。</span>
                  </span>
                </button>
              </div>
              <div className="setting-divider" />
              <div className="setting-row">
                <div className="setting-text">
                  <span className="setting-label">收藏库位置</span>
                  <code className="library-path" title={library.path}>
                    {library.path}
                  </code>
                  {library.error && <span className="setting-status is-warn">{library.error}</span>}
                  <span className="setting-desc">
                    迁移会把数据库和全部文件复制到你选择的新文件夹并立即切换过去；旧文件夹保持原样，确认无误后可自行删除。
                  </span>
                </div>
                <div className="setting-control">
                  <button
                    type="button"
                    className="btn btn--ghost"
                    disabled={migrating || snapshot.migrating || !library.available}
                    onClick={() => void handleMigrate()}
                  >
                    {migrating || snapshot.migrating ? (
                      <>
                        <LoaderCircle size={13} strokeWidth={1.8} className="is-spinning" aria-hidden="true" />
                        正在迁移…
                      </>
                    ) : (
                      <>
                        <FolderInput size={13} strokeWidth={1.8} aria-hidden="true" />
                        迁移收藏库…
                      </>
                    )}
                  </button>
                </div>
              </div>
            </Section>

            <footer className="settings-footer">
              <span className="settings-footer-mark" aria-hidden="true">
                <Monitor size={12} strokeWidth={1.8} />
              </span>
              <span>
                MistDock {snapshot?.version} · 阶段 5{snapshot && !snapshot.packaged ? ' · 开发模式' : ''}
              </span>
            </footer>
          </>
        )}
      </div>
    </div>
  )
}
