import { Menu, Tray, nativeImage } from 'electron'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { APP_NAME } from '@shared/constants'
import type { HotkeyStatus } from './hotkey'
import { log } from './logger'

export interface TrayHandlers {
  onShow: () => void
  onResetPlacement: () => void
  onQuit: () => void
}

export interface TrayController {
  destroy: () => void
}

function resolveTrayIcon(resourcesDir: string): Electron.NativeImage {
  const iconPath = path.join(resourcesDir, 'tray.png')
  if (!existsSync(iconPath)) {
    log.warn('tray', `tray icon not found at ${iconPath}`)
    return nativeImage.createEmpty()
  }
  return nativeImage.createFromPath(iconPath)
}

export function createTray(
  resourcesDir: string,
  handlers: TrayHandlers,
  hotkeyStatus: HotkeyStatus
): TrayController {
  const icon = resolveTrayIcon(resourcesDir)
  const tray = new Tray(icon)

  const hotkeyHint = !hotkeyStatus.registered
    ? '全局快捷键未注册（可在设置中修复）'
    : hotkeyStatus.holdMode === 'hold'
      ? `长按 ${hotkeyStatus.label} 呼出`
      : `按 ${hotkeyStatus.label} 切换显示（按住检测不可用）`

  const menu = Menu.buildFromTemplate([
    { label: hotkeyHint, enabled: false },
    { type: 'separator' },
    { label: '显示收藏夹', click: () => handlers.onShow() },
    { label: '重置窗口位置与大小', click: () => handlers.onResetPlacement() },
    { type: 'separator' },
    { label: `退出 ${APP_NAME}`, click: () => handlers.onQuit() }
  ])

  tray.setToolTip(`${APP_NAME} — ${hotkeyHint}`)
  tray.setContextMenu(menu)

  tray.on('click', () => handlers.onShow())

  log.info('tray', `tray created (${hotkeyStatus.registered ? 'hotkey registered' : 'hotkey not registered'})`)

  return {
    destroy: () => {
      try {
        tray.destroy()
      } catch (error) {
        log.warn('tray', 'failed to destroy tray', error)
      }
    }
  }
}
